/**
 * Session mover (Host half).
 *
 * Moves one idle Session into another Workspace the way the app itself
 * would: the log folder travels to the target Workspace's folder, the log
 * header's `cwd` is rewritten to that folder's path, and the Workspace entity's
 * own `attachSession` / `detachSession` (validated against the header) does the
 * accounting. The registry's canonical-cwd index is refreshed for that one
 * Session first, because it only rebuilds on startup.
 *
 * Every move is backed up (log folder + Workspace index) and rolled back if the
 * attach is refused, so a failure leaves the previous state rather than a
 * half-moved Session. Every HTTP route requires the host Connection's
 * Host/Origin checks and authenticated identity. The custom header is only
 * an additional cross-origin request guard, never an authentication credential.
 */
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createMover } from './mover.js?v=0.4.5'

const PREFIX = '/__session-mover'
const HEADER = 'x-session-mover'
const MAX_BODY = 256 * 1024

/** The `.dsh` home directory that holds storages, sessions and backups. */
function dshHome() {
  if (process.env.DSH_HOME) return process.env.DSH_HOME
  const profile = process.env.DSH_PROFILE_DIR
  if (profile) return path.dirname(path.dirname(profile))
  return path.join(os.homedir(), '.dsh')
}

function workspaceFile() {
  return path.join(dshHome(), 'storages', 'workspace.json')
}

function sessionsRoot() {
  return path.join(dshHome(), 'sessions')
}

/** Owned directory for backups and diagnostics. */
function pluginDir() {
  return path.join(dshHome(), 'backups', 'session-mover')
}

/**
 * Root for standalone conversation directories. Follows the projectless-chat
 * setting (read only) so 未分组 moves land where 新建独立对话 puts its chats.
 */
async function looseRoot() {
  const fallback = path.join(os.homedir(), 'Documents', 'DSH')
  try {
    const saved = JSON.parse(await fs.readFile(path.join(dshHome(), 'plugin-data', 'projectless-chat', 'settings.json'), 'utf8'))
    if (saved?.version === 1 && typeof saved.root === 'string' && path.isAbsolute(saved.root)) return path.normalize(saved.root)
  } catch { /* missing or unreadable: use the default */ }
  return fallback
}

/** Create <root>/<YYYY-MM-DD>/new-chat-<unique> for one conversation leaving its workspace. */
async function allocateLooseDir() {
  const now = new Date()
  const date = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-')
  const parent = path.join(await looseRoot(), date)
  await fs.mkdir(parent, { recursive: true })
  return fs.mkdtemp(path.join(parent, 'new-chat-'))
}

/**
 * Match the JSONL backend's projectKey, including UTF-16 escapes and its length cap.
 * Verified against dsh-v0.2.2-rc.1, session-persistence-jsonl/src/format.ts.
 * That helper is not exported by the installed backend; keep this adapter and
 * its path fixtures aligned with it. A different spelling fails stored identity checks.
 */
export function folderNameFor(workspacePath) {
  if (workspacePath.length === 0) throw new Error('cannot encode an empty project path')
  let readable = ''
  let separatorRun = false
  for (let i = 0; i < workspacePath.length; i++) {
    const code = workspacePath.charCodeAt(i)
    const ch = String.fromCharCode(code)
    if (ch === '/' || ch === '\\' || ch === ':') {
      if (!separatorRun) readable += '-'
      separatorRun = true
    } else {
      readable += /^[A-Za-z0-9._-]$/.test(ch)
        ? ch
        : '~' + code.toString(16).toUpperCase().padStart(4, '0')
      separatorRun = false
    }
  }
  const slug = readable.replace(/^-+/, '') || 'root'
  return `--${slug.slice(0, 251)}--`
}

async function readWorkspaces() {
  try {
    return JSON.parse(await fs.readFile(workspaceFile(), 'utf8'))
  } catch {
    return null
  }
}

/** Workspace ids that list a Session in the durable index. */
function holders(index, sessionId) {
  const workspaces = index?.tables?.workspaces
  if (!workspaces || typeof workspaces !== 'object') return []
  return Object.entries(workspaces)
    .filter(([, entry]) => Array.isArray(entry?.sessionIds) && entry.sessionIds.includes(sessionId))
    .map(([id, entry]) => ({ workspaceId: entry?.workspaceId ?? id, title: entry?.title ?? null, path: entry?.path ?? null }))
}

async function backupIndex(reason) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const dir = pluginDir()
  await fs.mkdir(dir, { recursive: true })
  const target = path.join(dir, `workspace-${stamp}-${reason}.json`)
  await fs.copyFile(workspaceFile(), target)
  return target
}

async function readJson(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY) throw new Error('request body too large')
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

function send(res, status, payload) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

function rejectRequest(ctx, req, res, peer) {
  let rejection
  try {
    const connection = ctx.get('connection')
    rejection = peer === undefined ? connection.requestRejection(req)
      : peer?.principal?.kind === 'owner' ? undefined : 403
  } catch {
    rejection = 503
  }
  // Only the host's explicit success (undefined) admits a request. Missing,
  // throwing or incompatible authentication must never fall back to a header.
  if (rejection !== undefined) {
    const status = rejection === 401 || rejection === 403 ? rejection : 503
    send(res, status, { ok: false, code: status === 401 ? 'UNAUTHORIZED' : status === 403 ? 'FORBIDDEN' : 'AUTH_UNAVAILABLE', error: status === 401 ? 'DSH authentication required' : status === 403 ? 'Request rejected by DSH' : 'DSH authentication unavailable' })
    return true
  }
  if (String(req.headers[HEADER] ?? '') !== '1') {
    send(res, 403, { ok: false, code: 'FORBIDDEN', error: 'missing header' })
    return true
  }
  return false
}

/** Locate the folder that currently holds one Session's log directory. */
async function findSessionFolder(sessionId) {
  let names = []
  try {
    names = await fs.readdir(sessionsRoot())
  } catch {
    return null
  }
  for (const name of names) {
    const sessionFolder = path.join(sessionsRoot(), name, sessionId)
    try {
      if ((await fs.stat(sessionFolder)).isDirectory()) return { folderName: name, sessionFolder }
    } catch {
      /* not in this folder */
    }
  }
  return null
}

// Node builds differ on whether they decode concatenated Zstd frames. DSH
// requires a single header line in frame one; leave all event bytes untouched.
function frameEnd(bytes, start) {
  if (bytes.readUInt32LE(start) !== 0xfd2fb528) throw new Error('Invalid frame')
  const descriptor = bytes.readUInt8(start + 4)
  if (descriptor & 0x1b) throw new Error('Unsupported frame')
  const checksum = descriptor & 4 ? 4 : 0
  const single = Boolean(descriptor & 0x20), size = descriptor >>> 6
  let offset = start + 5 + (single ? 0 : 1) + (size ? 1 << size : Number(single))
  for (;;) {
    const block = bytes.readUIntLE(offset, 3), type = (block >>> 1) & 3
    if (type === 3) throw new Error('Invalid block')
    offset += 3 + (type === 1 ? 1 : block >>> 3)
    if (block & 1) break
  }
  if (offset + checksum > bytes.length) throw new Error('Incomplete frame')
  return offset + checksum
}

/** Rewrite one Session log's header `cwd`, keeping the compressed JSONL shape. */
export async function rewriteSessionCwd(sessionFolder, nextCwd) {
  const { constants, zstdCompressSync, zstdDecompressSync } = await import('node:zlib')
  const file = path.join(sessionFolder, 'session.v4.jsonl.zstd')
  const compressed = await fs.readFile(file)
  const consumed = frameEnd(compressed, 0)
  const text = zstdDecompressSync(compressed.subarray(0, consumed), { maxOutputLength: 1024 * 1024 }).toString('utf8')
  if (!text.endsWith('\n') || text.indexOf('\n') !== text.length - 1) throw new Error('unexpected session header frame')
  const header = JSON.parse(text)
  if (header?.type !== 'session' || header.version !== 4 || header.id !== path.basename(sessionFolder)) throw new Error('unexpected session header')
  const previousCwd = header.cwd ?? null
  header.cwd = nextCwd
  const rewritten = zstdCompressSync(Buffer.from(JSON.stringify(header) + '\n', 'utf8'), {
    params: { [constants.ZSTD_c_checksumFlag]: 1 },
  })
  await fs.writeFile(file, Buffer.concat([rewritten, compressed.subarray(consumed)]))
  return { previousCwd, nextCwd }
}

/** Move one directory, falling back to copy+remove across volumes. */
async function moveDir(from, to) {
  await fs.mkdir(path.dirname(to), { recursive: true })
  try {
    await fs.rename(from, to)
  } catch {
    await fs.cp(from, to, { recursive: true })
    await fs.rm(from, { recursive: true, force: true })
  }
}

/**
 * Drop this Session from the registry's canonical-cwd index so the next
 * `readSessionHeader` re-reads persistence instead of a startup-time cache.
 * Undocumented internal fields: absence is reported, never fatal, and a stale
 * cache only makes `attachSession` refuse with its own validation error.
 */
function evictHeaderIndex(registry, sessionId) {
  const report = {}
  for (const key of ['headers', 'sessionPaths', 'missingSessionPaths', 'invalidSessionPaths']) {
    const map = registry?.[key]
    if (map && typeof map.delete === 'function') {
      try {
        report[key] = map.delete(sessionId)
      } catch {
        report[key] = 'failed'
      }
    } else {
      report[key] = 'absent'
    }
  }
  return report
}

// Activation must wait for every service the lifecycle adapter patches.
// Declaring only `webServer` let the plugin start before the Web app mounted
// `sessionController` and `workspaceRegistry`; its one-shot wiring check then
// failed permanently and every move reported UNSUPPORTED.
export const inject = [
  'webServer',
  'connection',
  'agents',
  'sessions',
  'sessionController',
  'workspaceRegistry',
  'sessionPersistence',
  'sessionQuery',
  'commands',
]

/**
 * Register the loopback routes the Client half calls.
 * @param ctx - plugin context; every service in `inject` is required. If any
 *   is missing the plugin stays PENDING and none of its routes (including
 *   `/__session-mover/status`) are registered.
 */
export function apply(ctx) {
  const mover = createMover(ctx, {
    findSessionFolder, sessionsRoot, folderNameFor, pluginDir, backupIndex,
    rewriteSessionCwd, evictHeaderIndex, readWorkspaces, holders, allocateLooseDir,
  })
  ctx.effect(() => ctx.provide('sessionMover', mover), 'session-mover: shared operation')
  ctx.effect(() => ctx.get('tools')?.register({
    name: 'session_move',
    deferLoading: true,
    description: 'List workspace identifiers or move an idle conversation to another workspace, changing its working directory. Workspace id "ungrouped" removes it from every workspace and gives it a new standalone directory. Loaded conversations are safely reopened with their pending input preserved. Running conversations must be stopped first. Header drops lead their pin partition; optional position inserts before or after a same-partition conversation. Successful moves return an undo token.',
    parameters: {
      type: 'object', properties: {
        action: { type: 'string', enum: ['list', 'move'] },
        sessionId: { type: 'string', description: 'Conversation id for move.' },
        workspaceId: { type: 'string', description: 'Target workspace id for move; obtain it with list. Omit when using undoToken.' },
        position: { type: 'object', description: 'Omit for first in the same pin partition. Use edge end without an anchor to append. Other edges require anchorSessionId. Opposite-partition anchors resolve to partition head.', properties: { anchorSessionId: { type: 'string' }, edge: { type: 'string', enum: ['before', 'after', 'end'] } }, required: ['edge'], additionalProperties: false },
        undoToken: { type: 'string', description: 'Token from a successful move to restore that conversation to its previous workspace and order; use with its sessionId.' },
      }, required: ['action'], additionalProperties: false,
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args) {
      if (args?.action === 'list') return mover.list()
      if (args?.action !== 'move') throw new Error('Unknown action')
      return mover.move(args)
    },
  }), 'session-mover: operation tool')
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: `${PREFIX}/settled`,
    handler: async (req, res, peer) => {
      if (rejectRequest(ctx, req, res, peer)) return
      if (req.method !== 'POST') return send(res, 405, { ok: false })
      try { send(res, 200, await mover.settle((await readJson(req)).sessionId)) }
      catch (error) { send(res, 400, { ok: false, error: error.message }) }
    },
  }), 'session-mover: settled metadata barrier')
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: `${PREFIX}/status`,
    handler: (req, res, peer) => {
      if (rejectRequest(ctx, req, res, peer)) return
      send(res, 200, { ok: true, ...mover.status() })
    },
  }), 'session-mover: operation status')
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${PREFIX}/ping`,
    handler: (req, res, peer) => {
      if (rejectRequest(ctx, req, res, peer)) return
      send(res, 200, { ok: true, app: 'session-mover', origin: ctx.webServer.getOrigin() })
    },
  }), 'session-mover: ping route')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${PREFIX}/env`,
    handler: async (req, res, peer) => {
      if (rejectRequest(ctx, req, res, peer)) return
      let zstd = false
      try {
        const zlib = await import('node:zlib')
        zstd = typeof zlib.zstdCompressSync === 'function'
      } catch {
        zstd = false
      }
      send(res, 200, {
        ok: true,
        node: process.versions.node,
        electron: process.versions.electron ?? null,
        zstd,
        sessionsRoot: sessionsRoot(),
        index: { headers: 'headers' in (ctx.get('workspaceRegistry') ?? {}) },
      })
    },
  }), 'session-mover: env route')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${PREFIX}/sessions`,
    handler: (req, res, peer) => {
      if (rejectRequest(ctx, req, res, peer)) return
      const registry = ctx.get('workspaceRegistry')
      if (!registry) return send(res, 200, { ok: false, error: 'workspaceRegistry unavailable' })
      send(res, 200, {
        ok: true,
        pinnedSessionIds: [...registry.pinnedSessionIds],
        workspaces: registry.list().map((workspace) => ({
          id: workspace.id,
          title: workspace.title,
          path: workspace.path,
          sessions: [...workspace.sessionIds],
        })),
      })
    },
  }), 'session-mover: sessions route')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${PREFIX}/live`,
    handler: (req, res, peer) => {
      if (rejectRequest(ctx, req, res, peer)) return
      const agents = ctx.get('agents')
      send(res, 200, { ok: true, live: agents ? agents.list().map((agent) => String(agent.id)) : [] })
    },
  }), 'session-mover: live route')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${PREFIX}/move`,
    handler: async (req, res, peer) => {
      if (rejectRequest(ctx, req, res, peer)) return
      if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'POST only' })
      try {
        const body = await readJson(req)
        const sessionId = String(body.sessionId ?? '')
        const workspaceId = String(body.workspaceId ?? '')
        if (!sessionId || !workspaceId) throw new Error('sessionId and workspaceId are required')
        const controller = ctx.get('workspaceController')
        if (!controller) throw new Error('workspaceController is not available')
        await backupIndex('before-reorder')
        const result = await controller.insertSessionBefore({
          workspaceId,
          sessionId,
          ...(body.beforeSessionId ? { beforeSessionId: String(body.beforeSessionId) } : {}),
        })
        send(res, 200, { ok: true, workspace: result?.workspace ?? null })
      } catch (error) {
        send(res, 400, { ok: false, error: error instanceof Error ? error.message : String(error) })
      }
    },
  }), 'session-mover: reorder route')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${PREFIX}/cwd`,
    handler: async (req, res, peer) => {
      if (rejectRequest(ctx, req, res, peer)) return
      if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'POST only' })
      try {
        const body = await readJson(req)
        const sessionId = String(body.sessionId ?? '')
        const target = String(body.path ?? '')
        if (!sessionId || !target) throw new Error('sessionId and path are required')
        const agents = ctx.get('agents')
        const workingDirectory = ctx.get('workingDirectory')
        if (!agents || !workingDirectory) throw new Error('agents or workingDirectory is not available')
        const agent = agents.get(sessionId)
        if (!agent) return send(res, 200, { ok: false, reason: 'not-live' })
        send(res, 200, { ok: true, directory: await workingDirectory.set(agent, target) })
      } catch (error) {
        send(res, 400, { ok: false, error: error instanceof Error ? error.message : String(error) })
      }
    },
  }), 'session-mover: cwd route')

  /** One operation for drag, undo and the agent tool. */
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: `${PREFIX}/relocate`,
    handler: async (req, res, peer) => {
      if (rejectRequest(ctx, req, res, peer)) return
      if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'POST only' })
      try {
        const result = await mover.move(await readJson(req))
        send(res, result.ok ? 200 : 409, result)
      } catch (error) {
        send(res, 400, { ok: false, code: 'BAD_REQUEST', error: error.message })
      }
    },
  }), 'session-mover: relocate route')

  /**
   * Recovery: account one on-disk Session to its own Workspace again after an
   * interrupted move left it unaccounted. Same validated attach as a move.
   */
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${PREFIX}/reattach`,
    handler: async (req, res, peer) => {
      if (rejectRequest(ctx, req, res, peer)) return
      if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'POST only' })
      try {
        const body = await readJson(req)
        const sessionId = String(body.sessionId ?? '')
        const workspaceId = String(body.workspaceId ?? '')
        const registry = ctx.get('workspaceRegistry')
        if (!registry) throw new Error('workspaceRegistry is not available')
        const workspace = registry.get(workspaceId)
        if (!workspace) throw new Error('unknown workspace')
        await backupIndex('before-reattach')
        const evicted = evictHeaderIndex(registry, sessionId)
        await workspace.attachSession(sessionId)
        send(res, 200, {
          ok: true,
          evicted,
          workspace: { id: workspace.id, title: workspace.title, sessions: [...workspace.sessionIds] },
          index: holders(await readWorkspaces(), sessionId),
        })
      } catch (error) {
        send(res, 400, { ok: false, error: error instanceof Error ? error.message : String(error) })
      }
    },
  }), 'session-mover: reattach route')


  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${PREFIX}/probe`,
    handler: async (req, res, peer) => {
      if (rejectRequest(ctx, req, res, peer)) return
      if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'POST only' })
      try {
        const body = await readJson(req)
        const dir = pluginDir()
        await fs.mkdir(dir, { recursive: true })
        await fs.writeFile(path.join(dir, 'rows-latest.json'), JSON.stringify(body, null, 2), 'utf8')
        send(res, 200, { ok: true })
      } catch (error) {
        send(res, 400, { ok: false, error: error instanceof Error ? error.message : String(error) })
      }
    },
  }), 'session-mover: probe route')
}
