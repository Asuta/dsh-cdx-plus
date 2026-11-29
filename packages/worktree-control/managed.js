import { createHash, randomUUID } from 'node:crypto'
import { addAbortListener } from 'node:events'
import { lstat, realpath } from 'node:fs/promises'
import { basename, isAbsolute, relative, resolve, sep } from 'node:path'
import { archiveWorktree, listWorktrees, managedCatalog, reconcilePendingRemoval, restoreArchive, samePath, withCommandContext, withRepoLock } from './git.js'
import { createDirectoryHintCache } from './session-location.js'
import { authorizeProject, projectIdentity } from './project-permission.js'

const absolute = value => typeof value === 'string' && isAbsolute(value)
const key = path => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path)
const contains = (root, path) => {
  if (!absolute(path)) return false
  const part = relative(key(root), key(path))
  return part !== '..' && !part.startsWith('..' + sep) && !isAbsolute(part)
}
const validRecovery = value => value && [value.repo, value.commonDir, value.path, value.cwd].every(absolute)
  && contains(value.path, value.cwd) && typeof value.id === 'string'
const spec = { name: 'dsh_worktree_management', version: 1, tables: {}, global: {
  initial: { repos: [], recovery: {} }, schema: { parse(value) {
    if (!Array.isArray(value?.repos) || !value.repos.every(absolute) || !value.recovery || Array.isArray(value.recovery)
      || typeof value.recovery !== 'object' || !Object.values(value.recovery).every(validRecovery)) throw new Error('无法读取工作树管理记录。')
    return value
  } },
} }
const blocked = '原工作树已删除，请先选择恢复工作树或在主项目继续。'
const changing = '工作树正在删除，请等待操作完成。'
export const DELETE_CHECK_TIMEOUT_MS = 45000

async function parallel(items, work) {
  const result = []
  let next = 0
  await Promise.all(Array.from({ length: Math.min(6, items.length) }, async () => {
    while (next < items.length) { const index = next++; result[index] = await work(items[index]) }
  }))
  return result
}

// A read-only sidebar lookup can be queued behind another operation. Its queue
// cannot delay the HTTP response after the caller's deadline.
async function archiveScopes(side, ids, signal) {
  const deadline = AbortSignal.timeout(12000)
  const stop = AbortSignal.any([signal, deadline])
  stop.throwIfAborted()
  let unsubscribe
  try {
    return await Promise.race([side.archiveScopes(ids), new Promise((_, reject) => {
      unsubscribe = addAbortListener(stop, () => reject(stop.reason))
    })])
  } catch (error) {
    if (deadline.aborted) throw new Error('核对联动归档的对话超时，请重试。')
    throw error
  } finally { unsubscribe?.[Symbol.dispose]() }
}

export function managedWorktrees(ctx, { signal, terminals, pendingForks, repositories, requestProjectGrant = authorizeProject }) {
  const deleting = new Map()
  const jobs = new Map(), generation = randomUUID()
  const permissionOffers = new WeakMap()
  let revision = 0
  const directoryHints = createDirectoryHintCache(ctx)
  const coldLocations = new Map()
  let persistenceIdentity
  let opening
  const storage = () => opening ??= ctx.storageDomain.open(spec).catch(error => { opening = undefined; throw error })
  const read = async () => (await storage()).global.get()
  const update = async change => {
    await withRepoLock('worktree-management:storage', async () => {
      const domain = await storage()
      await domain.global.set(change(domain.global.get()))
    })
  }
  const archived = () => new Set(ctx.workspaceRegistry.archivedSessionIds)
  const lookup = state => id => Object.hasOwn(state.recovery, id) ? state.recovery[id] : undefined
  const clearRecovery = id => update(state => ({ ...state, recovery: Object.fromEntries(Object.entries(state.recovery)
    .filter(([, item]) => item.id !== id)) }))
  const belongs = (tree, row) => contains(tree, row.cwd) || contains(tree, row.canonical)
  const deletingSession = id => [...deleting.values()].some(job => job.ids.has(id))
  const deletingPath = cwd => [...deleting.keys()].some(path => contains(path, cwd))

  function observeDirectory(id, cwd) {
    for (const [path, job] of deleting) {
      if (!job.related.has(id) && contains(path, cwd)) job.arrivals.set(id, cwd)
    }
  }

  async function recoveryFor(id) {
    const entry = lookup(await read())(id)
    if (!entry || deletingPath(entry.path)) return entry
    // A peer may already have restored this checkout; leave the normal recovery choice in place.
    if (!await lstat(entry.path).catch(() => null)) return entry
    const catalog = await listWorktrees(entry.repo).then(managedCatalog).catch(() => null)
    const snapshot = catalog && samePath(catalog.commonDir, entry.commonDir) && catalog.archives.find(record => record.id === entry.id)
    if ((snapshot?.checkoutStatus === 'intact' || snapshot?.pendingRemoval) && await withCommandContext(ctx, undefined,
      () => reconcilePendingRemoval(entry.repo, entry.commonDir, entry.id), signal, entry.repo).catch(() => false)) {
      await clearRecovery(entry.id)
      return lookup(await read())(id)
    }
    return { ...entry, partial: Boolean(snapshot?.removeError || snapshot?.pendingRemoval) }
  }

  async function sessionHeaders(stop = signal) {
    const records = await ctx.sessionQuery.listSessions(stop)
    const byId = new Map(records.map(({ header }) => [header.id, header]))
    for (const agent of ctx.agents.list()) byId.set(agent.id, agent.session.header)
    return byId
  }

  async function sessionRows(byId, { listing, verify, stop = signal } = {}) {
    const live = ctx.get('sessions')
    const cache = listing && ctx.get('sessionProjectionCache')
    const scan = listing && AbortSignal.any([stop, AbortSignal.timeout(3500)])
    const canonicalPaths = new Map()
    const canonicalize = path => {
      if (!absolute(path)) return
      const normalized = key(path)
      if (!canonicalPaths.has(normalized)) canonicalPaths.set(normalized, realpath(path).catch(() => undefined))
      return canonicalPaths.get(normalized)
    }
    const related = (id, cwd, canonical) => listing.items.some(group => contains(group.path, cwd) || contains(group.path, canonical)
      || group.trees.some(tree => tree.sessionIds?.includes(id) || contains(tree.path, cwd) || contains(tree.path, canonical)))
    return parallel([...byId], async ([id, header]) => {
      stop.throwIfAborted()
      const agent = ctx.agents.get(id)
      const session = agent?.session ?? live?.get(id)
      if (listing && listing.archived.has(id) && !session) return { id }
      let cwd, canonical, title, unknown = false
      try {
        if (session) {
          cwd = ctx.workingDirectory.get(session)
          if (!listing) title = session.snapshotEvents().findLast(event => event.type === 'session/title')?.data.title
        } else {
          const snapshot = verify?.snapshots.get(id)
          const fingerprint = snapshot?.location?.kind === 'jsonl' && typeof snapshot.revision === 'string'
            ? JSON.stringify([snapshot.location.path, snapshot.formatStatus, snapshot.revision, header.cwd, header.createdAt]) : undefined
          if (verify) {
            const { tree } = verify
            const previous = fingerprint && coldLocations.get(id)
            if (previous && previous.fingerprint === fingerprint && !live?.get(id) && !ctx.agents.get(id)) {
              cwd = previous.cwd ?? ctx.workingDirectory.defaultDirectory
              return { id, cwd, title: previous.title, canonical: await canonicalize(cwd) }
            }
            const initial = header.cwd ?? ctx.workingDirectory.defaultDirectory
            const matches = async path => contains(tree.path, path) || contains(tree.path, await canonicalize(path))
            if (snapshot && !tree.sessionIds?.includes(id) && !await matches(initial)) {
              const hints = await directoryHints.read(snapshot, stop).catch(() => undefined)
              stop.throwIfAborted()
              if (hints) {
                let possible = false
                for (const path of hints.directories) {
                  if (await matches(path)) { possible = true; break }
                }
                if (!possible && !live?.get(id) && !ctx.agents.get(id)) return { id, title: hints.title }
              }
            }
          }
          if (listing) {
            // Cold checkpoints are listing hints only; deletion reads the current log.
            let hints
            try { hints = cache?.cachedSnapshot(header, ['workingDirectory', 'title'])?.values } catch {}
            title = hints?.title
            if (hints?.workingDirectory !== undefined) {
              cwd = hints.workingDirectory ?? ctx.workingDirectory.defaultDirectory
              return { id, cwd, title, canonical: await canonicalize(cwd), estimated: true }
            }
            cwd = header.cwd ?? ctx.workingDirectory.defaultDirectory
            canonical = await canonicalize(cwd)
            if (!related(id, cwd, canonical) || scan.aborted) return { id, cwd, canonical, title, unknown: true }
          }
          const observation = await ctx.sessionQuery.observeSession(id, { projectionMode: 'none',
            signal: listing ? AbortSignal.any([scan, AbortSignal.timeout(1500)]) : stop })
          try {
            const observed = observation.events.findLast(event => event.type === 'working-directory/change')?.data.cwd ?? observation.header.cwd
            title = observation.events.findLast(event => event.type === 'session/title')?.data.title ?? title
            if (fingerprint && observation.source === 'prepared' && observation.revision === snapshot.revision) {
              coldLocations.set(id, { fingerprint, cwd: observed, title })
              if (coldLocations.size > 8192) coldLocations.delete(coldLocations.keys().next().value)
            }
            cwd = observed ?? ctx.workingDirectory.defaultDirectory
          }
          finally { observation[Symbol.dispose]() }
        }
      } catch { stop.throwIfAborted(); unknown = true; cwd ??= header.cwd }
      return { id, cwd, title, canonical: await canonicalize(cwd), running: agent?.status === 'running', unknown }
    })
  }

  async function verifiedRows(tree, stop) {
    const persistence = ctx.get('sessionPersistence')
    if (persistence?.identity !== persistenceIdentity) {
      coldLocations.clear()
      persistenceIdentity = persistence?.identity
    }
    if (typeof persistence?.list !== 'function') return sessionRows(await sessionHeaders(stop), { stop })
    const snapshots = new Map()
    const [listed] = await Promise.all([persistence.list({ signal: stop }), directoryHints.load()])
    for (const snapshot of listed) {
      if (snapshots.has(snapshot.header.id)) throw new Error('发现重复的对话记录，未删除工作树。')
      snapshots.set(snapshot.header.id, snapshot)
    }
    const headers = new Map([...snapshots].map(([id, snapshot]) => [id, snapshot.header]))
    for (const session of ctx.get('sessions')?.list() ?? []) headers.set(session.id, session.header)
    for (const agent of ctx.agents.list()) headers.set(agent.id, agent.session.header)
    try { return await sessionRows(headers, { verify: { tree, snapshots }, stop }) }
    finally { await directoryHints.flush() }
  }

  async function groups(headers, stop = signal) {
    const workspaces = ctx.workspaceRegistry.list()
    const { repos } = await read()
    const paths = [...new Map([...workspaces.map(item => item.path), ...repositories, ...repos, ...[...headers.values()].map(header => header.cwd)]
      .filter(absolute).map(path => [key(path), path])).values()]
    const unavailable = []
    const seen = new Set()
    const candidates = await parallel(paths, async path => {
      stop.throwIfAborted()
      if (!await realpath(path).catch(() => null)) {
        if (repos.some(repo => samePath(repo, path))) unavailable.push(path)
        return
      }
      const info = await listWorktrees(path, { signal: stop }).catch(() => null)
      stop.throwIfAborted()
      if (!info) { if (repos.some(repo => samePath(repo, path))) unavailable.push(path); return }
      if (seen.has(key(info.commonDir))) return
      seen.add(key(info.commonDir))
      const catalog = await managedCatalog(info).catch(() => null)
      stop.throwIfAborted()
      if (!catalog) { unavailable.push(info.worktrees.find(tree => !tree.bare)?.path ?? info.root); return }
      if (!catalog.trees.length && !catalog.archives.length) return
      const title = workspaces.find(item => samePath(item.path, catalog.path))?.title ?? basename(catalog.path)
      return { ...catalog, title }
    })
    const items = candidates.filter(Boolean).sort((a, b) => a.title.localeCompare(b.title) || a.path.localeCompare(b.path))
    if (items.some(item => !repos.some(path => samePath(path, item.path)))) {
      await update(state => ({ ...state, repos: [...new Map([...state.repos, ...items.map(item => item.path)].map(path => [key(path), path])).values()] }))
    }
    return { items, unavailable }
  }

  function blockers(tree, rows) {
    if (tree.pinned) return '请先取消固定这棵工作树。'
    if (tree.locked || tree.prunable) return '工作树已锁定或目录不可用。'
    if (ctx.sandboxPolicy.resolve().mode === 'read-only') return '当前设置为只读，无法删除工作树。'
    return activity(tree.path, rows)
  }

  function activity(path, rows) {
    if (terminals.using(path) || rows.some(row => ctx.get('terminalController')?.list(row.id)
      .some(terminal => terminal.state === 'running' && contains(path, terminal.cwd)))) return '请先关闭正在使用这棵工作树的终端。'
    if (rows.some(row => belongs(path, row) && (row.running || ctx.agents.get(row.id)?.status === 'running' || pendingForks.has(row.id)))
      || ctx.agents.list().some(agent => agent.status === 'running' && contains(path, ctx.workingDirectory.get(agent.session)))) return '请先等待这棵工作树中的任务结束。'
    return ''
  }

  function summarize(tree, rows, archiveSet) {
    const present = rows.filter(row => !archiveSet.has(row.id) && belongs(tree.path, row))
    const recorded = new Set(tree.sessionIds)
    const unknown = rows.some(row => !archiveSet.has(row.id) && row.unknown && (belongs(tree.path, row) || recorded.has(row.id)))
    return { path: tree.path, title: tree.branch || basename(tree.path), createdAt: tree.createdAt, pinned: tree.pinned,
      sessionIds: present.map(row => row.id).sort(), titles: Object.fromEntries(present.filter(row => row.title).map(row => [row.id, row.title])),
      unknown, blocked: blockers(tree, rows) }
  }

  async function targetOf(body, stop) {
    if (!absolute(body.repo) || !absolute(body.path)) throw new Error('工作树路径无效。')
    const { repos } = await read()
    if (![...repos, ...repositories, ...ctx.workspaceRegistry.list().map(item => item.path)].some(path => samePath(path, body.repo))) {
      throw new Error('找不到这棵托管的工作树，请刷新。')
    }
    const group = await managedCatalog(await listWorktrees(body.repo, { signal: stop }))
    const tree = samePath(group.path, body.repo) && group.trees.find(tree => samePath(tree.path, body.path))
    if (!tree) throw new Error('找不到这棵托管的工作树，请刷新。')
    return { group, tree }
  }

  const token = (group, tree, summary) => createHash('sha256')
    .update(JSON.stringify([group.commonDir, tree.path, tree.createdAt, tree.head, summary.sessionIds, summary.archiveIds, summary.scopes])).digest('hex')

  async function deletionPlan(group, tree, rows, stop) {
    const direct = summarize(tree, rows, archived())
    const side = ctx.get('sidebarChatLifecycle')
    const compatible = !side || typeof side.archiveScopes === 'function' && typeof side.archiveConfirmed === 'function'
    const scopes = side && compatible && direct.sessionIds.length ? await archiveScopes(side, direct.sessionIds, stop) : direct.sessionIds.map(id => [id])
    const archiveIds = [...new Set(scopes.flat())].sort()
    const plan = { ...direct, unknown: rows.some(row => row.unknown), archiveIds, scopes,
      titles: Object.fromEntries(rows.filter(row => archiveIds.includes(row.id) && row.title).map(row => [row.id, row.title])) }
    if (!compatible && direct.sessionIds.length) plan.blocked ||= '请更新侧边对话插件，再归档并删除这棵工作树。'
    if (archiveIds.some(id => ctx.agents.get(id)?.status === 'running' || pendingForks.has(id))) plan.blocked ||= '请先等待受影响的对话结束任务。'
    return { ...plan, confirmation: token(group, tree, plan) }
  }

  async function checkSessions(tree, stop = signal) {
    const deadline = AbortSignal.timeout(DELETE_CHECK_TIMEOUT_MS)
    const scan = AbortSignal.any([signal, stop, deadline])
    try {
      const rows = await verifiedRows(tree, scan)
      scan.throwIfAborted()
      return rows
    } catch (error) {
      if (deadline.aborted) throw new Error('核对关联对话超时，未删除工作树。请重试。')
      throw error
    }
  }

  async function deletion(body, confirm, stop = signal) {
    // Rediscover the requested checkout in its own Git catalog; don't rescan every project.
    const { group, tree } = await targetOf(body, stop)
    const rows = await checkSessions(tree, stop)
    const plan = await deletionPlan(group, tree, rows, stop)
    stop.throwIfAborted()
    const { confirmation } = plan
    if (!confirm || body.confirmation !== confirmation) return { plan }
    if (plan.unknown) throw new Error('暂时无法确认全部对话的工作目录，未删除工作树。')
    if (plan.blocked) throw new Error(plan.blocked)
    const path = tree.path
    const job = { ids: new Set(plan.archiveIds), related: new Set(rows.filter(row => belongs(path, row)).map(row => row.id)), arrivals: new Map() }
    for (const id of job.related) job.ids.add(id)
    deleting.set(path, job)
    let recoveryId
    let archivePhase = false
    let removed = false
    const archivedCount = () => archivePhase ? plan.archiveIds.filter(id => archived().has(id)).length : 0
    const recovery = (id, cwd) => [id, { repo: group.path, commonDir: group.commonDir, path, cwd, id: recoveryId }]
    // Path reuse does not attach an archived conversation to the new checkout.
    const saveRecovery = entries => update(state => ({ ...state, recovery: {
      ...state.recovery, ...Object.fromEntries(entries.filter(([id]) => !lookup(state)(id))),
    } }))
    const saveArrivals = async () => {
      while (job.arrivals.size) {
        const arrivals = [...job.arrivals]
        job.arrivals.clear()
        await saveRecovery(arrivals.map(([id, cwd]) => recovery(id, cwd)))
      }
    }
    const hasNewLiveSession = () => ctx.agents.list().some(agent => !job.related.has(agent.id) && contains(path, ctx.workingDirectory.get(agent.session)))
    try {
      const result = await withCommandContext(ctx, undefined, () => archiveWorktree(group.path, path, {
        currentPath: group.path, expectedCommonDir: group.commonDir, shouldRetain: () => signal.aborted || activity(path, rows) !== ''
          || job.arrivals.size > 0 || hasNewLiveSession()
          || recoveryId !== undefined && [...job.ids].some(id => !ctx.workspaceRegistry.archivedSessionIds.includes(id)),
        beforeRemoval: async (record, info) => {
          if (!samePath(info.commonDir, group.commonDir) || record.head !== tree.head) throw new Error('工作树已变化，请刷新后重试。')
          const latest = await checkSessions(tree)
          const fresh = await deletionPlan(group, tree, latest, signal)
          if (fresh.confirmation !== confirmation) {
            throw Object.assign(new Error('关联对话有变化，请重新确认。'), { plan: fresh })
          }
          if (fresh.unknown || fresh.blocked) throw new Error(fresh.blocked || '暂时无法确认全部对话的工作目录。')
          if (job.arrivals.size || hasNewLiveSession()) throw new Error('有对话正在加入工作树，未删除目录。请刷新后重试。')
          for (const row of latest.filter(row => belongs(path, row))) {
            job.related.add(row.id)
            job.ids.add(row.id)
          }
          archivePhase = true
          // Archive parents first so Sidebar Chat records which children should follow on restore.
          const direct = fresh.sessionIds.map((id, index) => ({ id, scope: fresh.scopes[index] }))
            .sort((a, b) => b.scope.length - a.scope.length)
          for (const { id, scope } of direct) {
            const side = ctx.get('sidebarChatLifecycle')
            if (side) {
              if (typeof side.archiveConfirmed !== 'function') throw new Error('侧边对话插件已变化，请刷新后重试。')
              await side.archiveConfirmed(id, scope)
            } else if (!archived().has(id)) await ctx.workspaceRegistry.archiveSession(id)
          }
          if (fresh.archiveIds.some(id => !archived().has(id))) throw new Error('受影响的对话尚未全部归档，未移除目录。')
          recoveryId = record.id
        },
        checkRemoval: async (_record, info) => {
          const latest = await checkSessions(tree)
          const archiveSet = archived()
          const related = latest.filter(row => belongs(path, row))
          if (latest.some(row => row.unknown) || related.some(row => !job.related.has(row.id) || !archiveSet.has(row.id)) || activity(path, latest)) {
            throw new Error('关联对话有变化，未移除目录。请刷新后重试。')
          }
          const catalog = await managedCatalog(info)
          const previous = lookup(await read())
          const ids = new Set(related.map(row => previous(row.id)?.id))
          for (const prior of catalog.archives) {
            if (!ids.has(prior.id) || !samePath(prior.path, path)) continue
            if (await reconcilePendingRemoval(group.path, group.commonDir, prior.id)) await clearRecovery(prior.id)
          }
          await saveRecovery(related.map(row => recovery(row.id, contains(path, row.cwd) ? row.cwd : row.canonical)))
        },
      }), signal, group.path)
      if (!result) throw new Error('工作树被重新使用，未移除目录。')
      removed = true
      // A session announced by a creation already in progress during Git's removal still gets a recovery path.
      if (job.arrivals.size) await saveArrivals()
      return { deleted: true, archivedCount: archivedCount() }
    } catch (error) {
      if (error.plan) return { plan: error.plan }
      if (recoveryId) {
        // If Git removal started, keep the recovery record even on partial failure.
        const catalog = await managedCatalog(await listWorktrees(group.path)).catch(() => null)
        if (error.checkoutStatus === 'intact' || catalog && !catalog.archives.some(archive => archive.id === recoveryId)) {
          await clearRecovery(recoveryId).catch(() => {})
        } else if (job.arrivals.size) await saveArrivals()
      }
      if (!archivePhase && !recoveryId && !removed && error.deniedRoot && samePath(error.deniedRoot, group.path)
        && ctx.workspaceRegistry.list().some(item => samePath(item.path, group.path))) {
        const identity = await projectIdentity(group.path, group.commonDir, tree.path).catch(() => null)
        if (identity) throw Object.assign(new Error('Windows 无法为这个项目准备写入权限。工作树已保留，本次没有归档对话。'), {
          offer: { repo: group.path, commonDir: group.commonDir, path: tree.path, createdAt: tree.createdAt, identity },
        })
      }
      throw Object.assign(new Error((archivedCount() ? '已归档 ' + archivedCount() + ' 条对话。' : '')
        + (removed ? '工作树目录已删除，快照已保留。' : '') + error.message, { cause: error }),
      { checkoutStatus: removed ? 'missing' : error.checkoutStatus })
    } finally { deleting.delete(path) }
  }

  const status = () => ({ generation, revision, jobs: [...jobs.values()] })
  const runDelete = body => withRepoLock('worktree-management:delete', () => deletion(body, true))

  async function verifyOffer(offer, body) {
    signal.throwIfAborted()
    if (ctx.sandboxPolicy.resolve().mode !== 'workspace-write' || !ctx.workspaceRegistry.list().some(item => samePath(item.path, offer.repo))) {
      throw new Error('项目或权限模式已变化，请重新核对。')
    }
    const { group, tree } = await targetOf(body, signal)
    if (!samePath(group.commonDir, offer.commonDir) || !samePath(tree.path, offer.path) || tree.createdAt !== offer.createdAt
      || await projectIdentity(group.path, group.commonDir, tree.path) !== offer.identity) throw new Error('项目或工作树已变化，请重新核对。')
  }

  function startDelete(body) {
    const { id, path, repo, confirmation, createdAt, title } = body
    if (!absolute(path) || !absolute(repo) || typeof confirmation !== 'string' || !/^[0-9a-f]{64}$/.test(confirmation)
      || typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id)) throw new Error('请先确认删除。')
    signal.throwIfAborted()
    const pathKey = key(path)
    const previous = jobs.get(pathKey)
    if (previous?.state === 'pending' || previous?.id === id) return status()
    const offer = previous && permissionOffers.get(previous)
    const authorizing = body.permissionFor !== undefined
    if (authorizing && (!offer || previous.id !== body.permissionFor || !samePath(repo, offer.repo))) throw new Error('本次授权请求已过期，请重新核对并删除。')
    if (authorizing && [...jobs.values()].some(job => job.state === 'pending' && job.authorizing)) throw new Error('已有项目正在等待 Windows 授权，请先处理该窗口。')
    if ([...jobs.values()].filter(job => job.state === 'pending').length >= 32) throw new Error('后台删除任务过多，请稍后重试。')
    const job = { id, path, createdAt: typeof createdAt === 'string' ? createdAt : undefined,
      title: typeof title === 'string' ? title.slice(0, 200) : basename(path), state: 'pending', ...(authorizing ? { authorizing: true } : {}) }
    const record = value => {
      jobs.delete(pathKey)
      jobs.set(pathKey, value)
      const completed = [...jobs].filter(([, item]) => item.state !== 'pending')
      for (const [old] of completed.slice(0, Math.max(0, completed.length - 32))) jobs.delete(old)
      revision++
    }
    record(job)
    // Keep running after the browser leaves Settings or closes the request.
    const run = async () => {
      if (authorizing) {
        await verifyOffer(offer, body)
        const { plan } = await deletion(body, false, signal)
        if (plan.confirmation !== confirmation || plan.unknown || plan.blocked) return { plan }
        if (!await requestProjectGrant({ repo: offer.repo, identity: offer.identity, signal, verify: () => verifyOffer(offer, body) })) {
          throw Object.assign(new Error('已取消授权。未重试删除。'), { offer })
        }
        record({ ...job, authorizing: false })
      }
      return runDelete({ repo, path, confirmation })
    }
    void run().then(result => {
      record(result.plan
        ? { ...job, state: 'failed', error: '工作树或关联对话有变化，请重新确认。' }
        : { ...job, state: 'deleted', archivedCount: result.archivedCount })
    }, error => {
      const failed = { ...job, state: error.checkoutStatus === 'missing' ? 'removed' : 'failed', error: error.message }
      if (error.offer) { failed.permissionRepo = error.offer.repo; permissionOffers.set(failed, error.offer) }
      record(failed)
    })
    return status()
  }

  return {
    deletingSession, deletingPath, observeDirectory,
    observeCreation(session) {
      if (deleting.size) observeDirectory(session.id, ctx.workingDirectory.get(session))
    },
    async blocksStep(agent) {
      return deletingSession(agent.id) || deletingPath(ctx.workingDirectory.get(agent.session)) || Boolean(await recoveryFor(agent.id))
    },
    async close() { await directoryHints.close(); if (opening) await (await opening.catch(() => null))?.close() },
    async guard(agent, path) {
      const cwd = ctx.workingDirectory.get(agent.session)
      if (deletingSession(agent.id) || deletingPath(cwd)) throw new Error(changing)
      if (path && deleting.size) {
        const target = resolve(cwd, path)
        if (deletingPath(target) || deletingPath(await realpath(target).catch(() => ''))) throw new Error(changing)
      }
      if (path === null && await recoveryFor(agent.id)) throw new Error(blocked)
    },
    async handle(action, body, requestSignal = signal) {
      if (action === 'managed-list') {
        const stop = AbortSignal.any([signal, requestSignal])
        const headers = await sessionHeaders(stop)
        const { items, unavailable } = await groups(headers, stop)
        const archiveSet = archived()
        const active = items.filter(item => item.trees.length)
        const rows = active.length ? await sessionRows(headers, { listing: { items: active, archived: archiveSet }, stop }) : []
        stop.throwIfAborted()
        return { unavailable, estimated: rows.some(row => row.estimated || row.unknown), groups: active.map(group => ({
          path: group.path, title: group.title, trees: group.trees.map(tree => summarize(tree, rows, archiveSet)),
        })) }
      }
      if (action === 'managed-delete-plan') return deletion(body, false, AbortSignal.any([signal, requestSignal]))
      if (action === 'managed-delete-start') return startDelete(body)
      if (action === 'managed-delete-status') return status()
      if (action === 'managed-delete') {
        if (!absolute(body.path) || typeof body.confirmation !== 'string') throw new Error('请先确认删除。')
        return runDelete(body)
      }
      if (action === 'managed-recovery') {
        const entry = await recoveryFor(body.sessionId)
        return entry ? { path: entry.path, ...(entry.partial ? { partial: true } : {}) } : null
      }
      if (!['worktree', 'project'].includes(body.choice)) throw new Error('请选择继续使用的目录。')
      return withRepoLock('session:' + body.sessionId, async () => {
        const entry = lookup(await read())(body.sessionId)
        if (!entry) return null
        const agent = ctx.agents.get(body.sessionId)
        if (!agent || archived().has(body.sessionId)) throw new Error('请先恢复并打开这条对话。')
        const info = await listWorktrees(entry.repo)
        if (!samePath(info.commonDir, entry.commonDir)) throw new Error('原项目的仓库已变化，无法安全恢复。')
        return agent.runMaintenance(async maintenance => {
          const stop = AbortSignal.any([maintenance, signal])
          let target = entry.repo
          if (body.choice === 'worktree') {
            if (ctx.sandboxPolicy.resolve({ session: agent.session }).mode === 'read-only') throw new Error('当前对话处于只读模式。')
            const tree = await withCommandContext(ctx, agent.session,
              () => restoreArchive(entry.repo, entry.id, { reuse: true, sessionId: agent.id }), stop)
            target = tree.path
            const original = await realpath(entry.cwd).catch(() => null)
            if (original && contains(tree.path, original) && (await lstat(original)).isDirectory()) target = original
          }
          const path = await ctx.workingDirectory.set(agent, target, stop)
          await update(state => {
            const recovery = { ...state.recovery }
            if (lookup(state)(agent.id)?.id === entry.id) delete recovery[agent.id]
            return { ...state, recovery }
          })
          return { path }
        })
      })
    },
  }
}
