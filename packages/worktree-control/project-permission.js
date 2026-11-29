import { execFile } from 'node:child_process'
import { lstat, realpath, opendir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { win32 as path } from 'node:path'
import { promisify } from 'node:util'

const execute = promisify(execFile)
const fold = value => path.resolve(value).toLowerCase()
const below = (root, dir) => fold(dir).startsWith(fold(root) + '\\')

// Match the wrapper's provisioning error for *this* root, not an arbitrary
// Git permission error, another grant (e.g. TEMP), or a repository-supplied path.
export function deniedProjectGrant(exitCode, stderr, root) {
  if (exitCode !== 127 || typeof root !== 'string') return false
  const match = /^windows-acl-run: SetNamedSecurityInfoW failed \(Win32 5\): grantWrite\(([^\r\n]+)\)$/i.exec(stderr.trim())
  return !!match && match[1].replaceAll('/', '\\').toLowerCase() === root.replaceAll('/', '\\').toLowerCase()
}

export async function projectIdentity(repo, commonDir, tree) {
  if (process.platform !== 'win32' || !/^[A-Z]:[\\/]/i.test(repo) || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(repo)
    || fold(repo) === fold(path.parse(repo).root) || !below(repo, tree) || fold(commonDir) !== fold(path.join(repo, '.git'))) return null
  const protectedRoots = [process.env.SystemRoot, process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramData]
  if ([homedir(), ...protectedRoots].filter(Boolean).some(p => fold(p) === fold(repo) || below(repo, p))
    || protectedRoots.filter(Boolean).some(p => below(p, repo))) return null
  const ids = []
  for (const dir of [repo, commonDir]) {
    const st = await lstat(dir, { bigint: true })
    if (!st.isDirectory() || !st.ino || fold(await realpath(dir)) !== fold(dir)) return null
    ids.push(st.dev + ':' + st.ino)
  }
  return ids.join('/')
}

async function checkContents(repo, signal) {
  const dirs = [repo]; let count = 0
  while (dirs.length) {
    const dir = dirs.pop()
    for await (const entry of await opendir(dir)) {
      signal.throwIfAborted()
      if (++count > 250000) throw new Error('项目过大，无法核实授权范围。请在 Windows 中管理项目权限。')
      const name = path.join(dir, entry.name), st = await lstat(name)
      if (st.isSymbolicLink() || (!st.isDirectory() && (!st.isFile() || st.nlink !== 1))) {
        throw new Error('项目包含链接或非常规文件，无法限定授权范围，未更改权限。')
      }
      if (st.isDirectory()) dirs.push(name)
    }
  }
}

// This is an operator action on the Windows host, separate from sandboxed Git.
// No shell input from HTTP; Windows displays the same server-selected path
// that receives the grant. An unattended host cannot consent.
const native = async (repo, script, signal, identity = '') => {
  const system = path.join(process.env.SystemRoot, 'System32')
  const env = { ...process.env, DSH_WORKTREE_GRANT_ROOT: repo, DSH_WORKTREE_GRANT_ID: identity }
  return execute(path.join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    { cwd: system, env, windowsHide: true, signal, timeout: 120000, maxBuffer: 32768 })
}
const ask = [
  "$ErrorActionPreference='Stop'", 'if (![Environment]::UserInteractive) { exit 2 }',
  'Add-Type -AssemblyName PresentationFramework',
  '$msg="允许当前 Windows 账号长期取得以下项目内文件的所有权，以便 DSH 管理工作树吗？此项权限由项目内的文件、文件夹和其他工作树继承。" + [Environment]::NewLine + [Environment]::NewLine + $env:DSH_WORKTREE_GRANT_ROOT + [Environment]::NewLine + [Environment]::NewLine + "确认后将重新核对原来的删除请求。"',
  "if ([Windows.MessageBox]::Show($msg,'DSH · 项目长期授权','YesNo','Question','No') -eq 'Yes') { 'approved' }",
].join('\n')

export async function authorizeProject({ repo, identity, verify, signal }) {
  const { stdout } = await native(repo, ask, signal).catch(() => {
    throw new Error('未收到本机 Windows 的确认（窗口不可用或已超时）。未更改权限。')
  })
  if (stdout.trim() !== 'approved') return false
  await grantApprovedProject({ repo, identity, verify, signal })
  return true
}

// Called only after the host-local dialog, never exposed as a web action.
export async function grantApprovedProject({ repo, identity, verify, signal }) {
  await verify()
  await checkContents(repo, signal)
  await verify()
  signal.throwIfAborted()
  if (!/^\d+:\d+\/\d+:\d+$/.test(identity)) throw new Error('无法核实项目身份，未更改权限。')
  const script = await readFile(new URL('./project-permission.ps1', import.meta.url), 'utf8')
  await native(repo, script, signal, identity).catch(() => { throw new Error('Windows 未能完成或核实项目授权，未重试删除。请检查项目路径和当前账号的目录权限。') })
}
