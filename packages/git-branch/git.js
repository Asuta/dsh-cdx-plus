import { execFile } from 'node:child_process'
import { realpath } from 'node:fs/promises'
import { promisify, stripVTControlCharacters } from 'node:util'
import { isAbsolute, normalize, relative, sep } from 'node:path'

const exec = promisify(execFile)
const MAX_OUTPUT = 4 * 1024 * 1024
const LOCAL = 'refs/heads/'
const REMOTE = 'refs/remotes/'
export const gitOptions = ['--no-pager', '-c', 'core.quotepath=false', '-c', 'core.fsmonitor=false']

export function gitEnvironment() {
  const keep = /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|USERPROFILE|HOMEDRIVE|HOMEPATH|HOME|APPDATA|LOCALAPPDATA|TEMP|TMP|TMPDIR|LANG|LC_ALL|SSH_AUTH_SOCK|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY|NO_PROXY)$/i
  return {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => keep.test(key))),
    GIT_CONFIG_COUNT: '0', GIT_CONFIG_PARAMETERS: '', GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never', GIT_OPTIONAL_LOCKS: '0',
    GIT_ALLOW_PROTOCOL: 'file:git:http:https:ssh',
  }
}

export function gitError(detail, code) {
  const message = stripVTControlCharacters(detail).replace(/((?:https?|ssh):\/\/)[^\s/@]+@/gi, '$1[redacted]@').trim()
  const error = new Error(message.slice(-2400) || 'Git: ' + code)
  error.gitCode = code
  return error
}

export async function readGit(cwd, args, signal) {
  try {
    return (await exec('git', [...gitOptions, ...args], {
      cwd, signal, windowsHide: true, timeout: 7000, maxBuffer: MAX_OUTPUT, env: gitEnvironment(),
    })).stdout
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('找不到 Git 或当前工作目录。')
    throw gitError(error.stderr || '', error.code || error.signal || 'timeout')
  }
}

export function pathKey(path) {
  return process.platform === 'win32' ? normalize(path).toLowerCase() : normalize(path)
}

export async function checkout(cwd, run = readGit) {
  try {
    return (await run(cwd, ['rev-parse', '--show-toplevel'])).replace(/\r?\n$/, '')
  } catch (error) {
    if (/not a git repository|must be run in a work tree/i.test(error.message)) return null
    throw error
  }
}

export async function gitDirectories(root, run = readGit) {
  const [worktree, common] = (await run(root, ['rev-parse', '--path-format=absolute', '--absolute-git-dir', '--git-common-dir']))
    .replace(/\r?\n$/, '').split(/\r?\n/)
  if (!worktree || !common) throw new Error('无法读取 Git 元数据目录。')
  return Promise.all([worktree, common].map(path => realpath(path)))
}

export async function branchWriteBlock(policy, paths, platform = process.platform) {
  if (policy.mode === 'read-only') return 'read-only'
  if (policy.mode !== 'workspace-write' || platform !== 'win32') return null
  // DSH's Windows process sandbox grants the workspace root, not the file tools' extra roots.
  const workspace = await realpath(policy.workspaceRoot).catch(() => null)
  if (!workspace) return 'outside-workspace'
  for (const path of paths) {
    const resolved = await realpath(path).catch(() => null)
    if (!resolved) return 'outside-workspace'
    const suffix = relative(pathKey(workspace), pathKey(resolved))
    if (isAbsolute(suffix) || suffix === '..' || suffix.startsWith('..' + sep)) return 'outside-workspace'
  }
  return null
}

export async function head(root, run = readGit) {
  try {
    const current = (await run(root, ['symbolic-ref', '--quiet', 'HEAD'])).trim()
    return { current, detached: null }
  } catch (error) {
    if (error.gitCode !== 1) throw error
    return { current: null, detached: (await run(root, ['rev-parse', '--short', 'HEAD'])).trim() }
  }
}

export async function catalog(root, run = readGit) {
  const [current, output, remotesOut] = await Promise.all([
    head(root, run),
    run(root, ['for-each-ref', '--format=%(refname)%00%(objectname)%00%(upstream)%00%(symref)', LOCAL, REMOTE]),
    run(root, ['remote']),
  ])
  const remotes = remotesOut.trim().split(/\r?\n/).filter(Boolean).sort((a, b) => b.length - a.length)
  const branches = output.split(/\r?\n/).filter(Boolean).flatMap(line => {
    const [ref, oid, upstream, symbolic] = line.split('\0')
    if (ref.startsWith(LOCAL)) return [{ ref, name: ref.slice(LOCAL.length), oid, upstream }]
    if (symbolic || !ref.startsWith(REMOTE)) return []
    const name = ref.slice(REMOTE.length)
    const remote = remotes.find(candidate => name.startsWith(candidate + '/')) || name.split('/')[0]
    if (!name.slice(remote.length + 1)) return []
    return [{ ref, name, localName: name.slice(remote.length + 1), remote, oid }]
  })
  return { ...current, branches, hasRemotes: remotes.length > 0 }
}

async function branchName(root, value, run) {
  if (typeof value !== 'string' || !value || value.length > 255 || value.startsWith('-') || value.includes('\0') || value.includes('@{')) {
    throw new Error('请输入有效的分支名。')
  }
  try {
    if ((await run(root, ['check-ref-format', '--branch', value])).trim() === value) return value
  } catch (error) {
    if (error.gitCode !== 128 && error.gitCode !== 1) throw error
  }
  throw new Error('分支名无效：' + value)
}

async function refreshRemoteBranches(root, read, write) {
  const remotes = (await read(root, ['remote'])).split(/\r?\n/).filter(Boolean)
  // Read the effective config once, including skip flags that fetch --all honors.
  let config = ''
  try { config = await read(root, ['config', '--null', '--get-regexp', '^remote\\..*\\.(fetch|skipfetchall|skipdefaultupdate)$']) }
  catch (error) { if (error.gitCode !== 1) throw error }
  const entries = new Map()
  for (const entry of config.split('\0').filter(Boolean)) {
    const separator = entry.indexOf('\n')
    const key = separator < 0 ? entry : entry.slice(0, separator)
    const values = entries.get(key) ?? []
    values.push(separator < 0 ? 'true' : entry.slice(separator + 1))
    entries.set(key, values)
  }
  for (const remote of remotes) {
    const key = 'remote.' + remote + '.', namespace = REMOTE + remote + '/'
    if (['skipfetchall', 'skipdefaultupdate'].some(flag => /^(true|yes|on|[1-9]\d*)$/i.test(entries.get(key + flag)?.at(-1) ?? ''))) continue
    const configured = entries.get(key + 'fetch') ?? []
    const branchSpecs = configured.filter(spec => {
      if (spec.startsWith('^')) return false
      const [src, dst] = spec.replace(/^\+/, '').split(':')
      return src.startsWith(LOCAL) && dst?.startsWith(namespace)
    })
    if (!branchSpecs.length) continue
    // Ignore the implicit refmap so configured tag/local branch mappings cannot be applied or pruned.
    await write(root, ['fetch', '--prune', '--no-prune-tags', '--no-tags', '--no-recurse-submodules', '--no-auto-maintenance',
      '--refmap=', '--', remote, ...branchSpecs, ...configured.filter(spec => spec.startsWith('^'))])
  }
}

export async function changeBranch(root, action, body, { read = readGit, write = read } = {}) {
  const switchArgs = ['switch', '--no-recurse-submodules', '--no-overwrite-ignore']
  if (action === 'fetch') {
    await refreshRemoteBranches(root, read, write)
    return
  }
  const state = await catalog(root, read)
  const branch = state.branches.find(item => item.ref === body.ref && item.oid === body.oid)
  if (!branch) throw new Error('所选分支已变更，请重新选择。')
  if (action === 'switch') {
    if (!branch.remote) {
      await write(root, [...switchArgs, '--no-guess', '--', branch.name])
      return
    }
    const name = await branchName(root, body.name ?? branch.localName, read)
    const existing = state.branches.find(item => !item.remote && item.name === name)
    if (existing) {
      if (existing.upstream !== branch.ref) throw new Error('同名本地分支没有跟踪该远端分支，请换一个本地名称。')
      await write(root, [...switchArgs, '--no-guess', '--', name])
      return
    }
    await write(root, [...switchArgs, '--track=direct', '-c', name, '--', branch.ref])
    return
  }
  if (action === 'create' || action === 'create-switch') {
    const name = await branchName(root, body.name, read)
    if (action === 'create') await write(root, ['branch', '--no-track', '--', name, branch.ref])
    else await write(root, [...switchArgs, '--no-track', '-c', name, '--', branch.ref])
    return
  }
  if (branch.remote) throw new Error('只能重命名或删除本地分支。')
  if (action === 'rename') {
    const name = await branchName(root, body.name, read)
    await write(root, ['branch', '-m', '--', branch.name, name])
  } else if (action === 'delete') {
    await write(root, ['branch', '-d', '--', branch.name])
  }
}
