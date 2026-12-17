import { isAbsolute } from 'node:path'
import { branchWriteBlock, catalog, changeBranch, checkout, gitDirectories, gitEnvironment, gitError, gitOptions, head, pathKey, readGit } from './git.js'

export const name = 'dsh-asuta-git-branch'
export const inject = ['webServer', 'connection', 'agents', 'workingDirectory', 'sandboxPolicy', 'sandbox', 'subprocess']
const API = '/asuta-git-branch/api'
const READS = new Set(['head', 'list'])
const WRITES = new Set(['switch', 'create', 'create-switch', 'rename', 'delete', 'fetch'])
const OUTSIDE_WORKSPACE = '当前对话的可写范围不包含检出目录或 Git 元数据，无法更改 Git 分支。'

export function apply(ctx) {
  const busy = new Set()
  const lifetime = new AbortController()
  ctx.effect(() => () => lifetime.abort())
  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: API, handler: async (req, res, peer) => {
    const send = (status, payload) => {
      if (res.destroyed || res.writableEnded) return
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify(payload))
    }
    let allowed = false
    try { allowed = peer === undefined ? ctx.connection.requestRejection(req) === undefined : peer?.principal?.kind === 'owner' } catch {}
    if (!allowed) return send(403, { error: '请求未通过 DSH 身份验证。' })
    if (req.method !== 'POST') return send(405, { error: 'POST required' })
    if (req.headers['content-type']?.split(';')[0] !== 'application/json') return send(415, { error: 'JSON required' })
    try {
      const endpoint = new URL(req.url, 'http://dsh.local').pathname
      const action = endpoint.startsWith(API + '/') ? endpoint.slice(API.length + 1) : ''
      if (!READS.has(action) && !WRITES.has(action)) return send(404, { error: '未知分支操作。' })
      const chunks = []; let size = 0
      for await (const chunk of req) {
        size += chunk.length
        if (size > 16 * 1024) return send(413, { error: '请求过大。' })
        chunks.push(chunk)
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if (!body || typeof body.sessionId !== 'string' || !/^[\w-]{1,100}$/.test(body.sessionId)) {
        return send(400, { error: '无效的会话 ID。' })
      }
      const agent = ctx.agents.get(body.sessionId)
      if (!agent) return send(409, { error: '会话尚未连接，请稍后重试。' })
      const cwd = ctx.workingDirectory.get(agent.session)
      if (typeof cwd !== 'string' || !isAbsolute(cwd)) throw new Error('当前对话没有可用的工作目录。')
      const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(action === 'fetch' ? 90_000 : 30_000)])
      const read = (path, args) => readGit(path, args, signal)
      const root = await checkout(cwd, read)
      if (READS.has(action)) {
        if (!root) return send(200, { value: null })
        const policy = ctx.sandboxPolicy.resolve({ session: agent.session })
        const [value, dirs] = await Promise.all([
          action === 'head' ? head(root, read) : catalog(root, read),
          process.platform === 'win32' && policy.mode === 'workspace-write' ? gitDirectories(root, read) : [],
        ])
        const writeBlock = await branchWriteBlock(policy, [root, ...dirs])
        return send(200, { value: { ...value, root, writable: !writeBlock, writeBlock } })
      }
      if (!root || typeof body.root !== 'string' || pathKey(body.root) !== pathKey(root)) throw new Error('工作目录已变化，请重新打开分支列表。')
      const assertSession = () => {
        if (ctx.agents.get(body.sessionId) !== agent || ctx.workingDirectory.get(agent.session) !== cwd) {
          throw new Error('工作目录已变化，请重新打开分支列表。')
        }
        const policy = ctx.sandboxPolicy.resolve({ session: agent.session })
        if (policy.mode === 'read-only') throw new Error('当前对话为只读模式，无法更改 Git 分支。')
        return policy
      }
      assertSession()
      const dirs = await gitDirectories(root, read)
      const key = pathKey(dirs[1])
      if (busy.has(key)) return send(409, { error: '同一仓库正在处理分支操作，请稍后重试。' })
      busy.add(key)
      try {
        const assertWritable = async policy => {
          if (await branchWriteBlock(policy, [root, ...dirs])) throw new Error(OUTSIDE_WORKSPACE)
        }
        await assertWritable(assertSession())
        const write = async (path, args) => {
          const policy = assertSession()
          await assertWritable(policy)
          const argv = [await ctx.subprocess.resolveExecutable('git', undefined, signal), ...gitOptions, ...args]
          const wrapped = policy.mode === 'danger-full-access' ? argv : (await ctx.sandbox.confine(argv, policy, signal)).argv
          signal.throwIfAborted()
          const current = assertSession()
          if (current.mode !== policy.mode || current.workspaceRoot !== policy.workspaceRoot ||
            JSON.stringify(current.additionalWritableRoots) !== JSON.stringify(policy.additionalWritableRoots)) {
            throw new Error('对话权限已变化，请重试。')
          }
          const child = ctx.subprocess.spawn({ argv: wrapped, cwd: path, env: gitEnvironment(), signal, graceMs: 3000,
            stdio: { stdin: 'ignore', stdout: { maxBytes: 8192 }, stderr: { maxBytes: 8192 } } })
          try {
            const result = await child.done
            signal.throwIfAborted()
            if (result.exitCode !== 0) {
              const detail = child.collected.stderr.readFrom(0).text || child.collected.stdout.readFrom(0).text
              throw gitError(detail, result.signal ?? result.exitCode)
            }
          } finally { child.terminate(); await child.waitForExit() }
        }
        await changeBranch(root, action, body, { read, write })
        return send(200, { value: true })
      } finally { busy.delete(key) }
    } catch (error) {
      return send(400, { error: error.name === 'TimeoutError' ? 'Git 操作超时，请核对当前分支后重试。' : String(error.message ?? error) })
    }
  } }), 'git-branch: API')
}
