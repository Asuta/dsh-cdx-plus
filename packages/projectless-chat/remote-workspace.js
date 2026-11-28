import path from 'node:path'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { defaultHome } from './core.js'

export const remoteWorkspaceId = 'projectless-ungrouped'
// Remote 0.6.5 validates every row before looking up the requested workspace.
const maxRemoteSessionIds = 2048
const original = Symbol.for('cordis.original')

function wrap(service, key, wrapMethod) {
  const target = service[original] ?? service
  const previous = Object.getOwnPropertyDescriptor(target, key)
  const method = target[key]
  const replacement = wrapMethod(method)
  Object.defineProperty(target, key, { value: replacement, configurable: true, writable: true })
  return () => {
    if (target[key] !== replacement) return
    if (previous) Object.defineProperty(target, key, previous)
    else delete target[key]
  }
}

async function readUngroupedIds(ctx, receiver, signal) {
  const { items } = await receiver.ctx.get('sessionController').list({}, signal)
  const assigned = new Set(ctx.workspaceRegistry.list().flatMap(workspace => workspace.sessionIds))
  const ids = []
  // The host orders by recent activity. Leave archive and pin filtering to clients.
  for (const item of items) {
    if (item.cwd === undefined || item.origin === 'subagent' || assigned.has(item.sessionId)) continue
    ids.push(item.sessionId)
    if (ids.length === maxRemoteSessionIds) break
  }
  return ids
}

async function* followWithUngrouped(ctx, receiver, follow, makeRow, signal) {
  const lifetime = new AbortController()
  const stop = AbortSignal.any([signal, lifetime.signal])
  const stream = follow.call(receiver, stop)[Symbol.asyncIterator]()
  let dirty = false
  let wake
  let readyFrame
  let row
  let started = false
  const update = () => { dirty = true; wake?.() }
  const listeners = [
    ctx.on('session/created', update, { global: true }),
    ctx.on('session/disposed', update, { global: true }),
    ctx.on('domain/changed', change => { if (change.domain === 'workspace') update() }),
  ]
  const requestFrame = () => {
    void stream.next().then(value => ({ value }), error => ({ error })).then(result => {
      readyFrame = result
      wake?.()
    })
  }
  async function snapshot() {
    try {
      return await readUngroupedIds(ctx, receiver, stop)
    } catch (error) {
      if (stop.aborted) throw error
      ctx.logger.warn('projectless-chat: could not refresh the Remote workspace: ' + error.message)
      return row?.sessionIds
    }
  }
  try {
    requestFrame()
    while (!stop.aborted) {
      // Session creation and removal do not produce native Workspace frames.
      // Use a coalesced notification and preserve all native stream frames.
      if (!readyFrame && !(started && dirty)) await new Promise(resolve => { wake = resolve })
      wake = undefined
      if (stop.aborted) return
      const result = readyFrame
      readyFrame = undefined
      if (result && 'error' in result) throw result.error
      if (result?.value.done) return
      const frame = result?.value.value
      if (frame) requestFrame()
      if (frame?.type === 'baseline' || frame?.type === 'replace') {
        started = true
        dirty = false
        const next = await snapshot()
        if (next) row = makeRow(next, row)
        yield row ? { ...frame, value: { ...frame.value, items: [...frame.value.items, row] } } : frame
        continue
      }
      if (frame?.type === 'order') {
        yield row ? { ...frame, workspaceIds: [...frame.workspaceIds, remoteWorkspaceId] } : frame
        continue
      }
      if (frame) yield frame
      if (!started || !dirty) continue
      dirty = false
      await nextTurn(undefined, { signal: stop })
      const next = await snapshot()
      if (!next) continue
      if (!row || next.length !== row.sessionIds.length || next.some((id, index) => id !== row.sessionIds[index])) {
        row = makeRow(next, row)
        yield { type: 'upsert', workspace: row }
      }
    }
  } catch (error) {
    if (!stop.aborted) throw error
  } finally {
    lifetime.abort()
    for (const dispose of listeners) dispose()
    await stream.return?.()
  }
}

export function installRemoteWorkspace(ctx, settings) {
  ctx.effect(() => {
    const gateway = ctx.dshRemote.localGateway
    if (typeof gateway?.createPeer !== 'function') return
    const peers = new WeakSet()
    // Legacy Remote opens a row by path via workspace/create. Give it a stable
    // selector under plugin data, separate from any folder chosen for sessions.
    const workspacePath = path.join(defaultHome(), 'plugin-data', 'projectless-chat', 'remote-workspace')
    const createdAt = new Date().toISOString()
    const makeRow = (sessionIds, previous) => ({
      workspaceId: remoteWorkspaceId, title: '未分组', path: workspacePath, sessionIds, createdAt,
      updatedAt: new Date(Math.max(Date.now(), (previous ? Date.parse(previous.updatedAt) : 0) + 1)).toISOString(),
    })
    // Tag by the Remote Host carrier that hands the Peer to the bridge. Browser
    // and Remote Peers both have owner permissions, so principal alone is insufficient.
    const stopTracking = wrap(gateway, 'createPeer', createPeer => function (...args) {
      const carrier = createPeer.apply(this, args)
      if (carrier !== gateway && carrier?.peer?.principal.kind === 'owner') peers.add(carrier.peer)
      return carrier
    })
    const fromRemote = receiver => peers.has(receiver.ctx.invocation?.peer)
    const active = new AbortController()
    const stopFollow = wrap(ctx.workspaceController, 'follow', follow => function (signal) {
      if (active.signal.aborted || !fromRemote(this)) return follow.call(this, signal)
      return followWithUngrouped(ctx, this, follow, makeRow, AbortSignal.any([signal, active.signal]))
    })
    const stopOpen = wrap(ctx.workspaceController, 'create', create => async function (request) {
      if (active.signal.aborted || request.path !== workspacePath || !fromRemote(this)) return create.call(this, request)
      const signal = AbortSignal.any([this.ctx.invocation.signal, active.signal])
      const sessionIds = await readUngroupedIds(ctx, this, signal)
      return { workspace: makeRow(sessionIds), created: false }
    })
    const stopReorder = wrap(ctx.workspaceController, 'insertBefore', insertBefore => async function (request) {
      if (active.signal.aborted || !fromRemote(this)) return insertBefore.call(this, request)
      const { beforeWorkspaceId, ...rest } = request
      const result = await insertBefore.call(this, beforeWorkspaceId === remoteWorkspaceId ? rest : request)
      return { ...result, workspaceIds: [...result.workspaceIds, remoteWorkspaceId] }
    })
    const stopCreate = wrap(ctx.sessionController, 'create', create => async function (request) {
      if (active.signal.aborted || request.workspaceId !== remoteWorkspaceId || request.cwd !== undefined
        || !fromRemote(this)) return create.call(this, request)
      const { workspaceId, ...rest } = request
      const { cwd } = await settings.allocate()
      return create.call(this, { ...rest, cwd })
    })
    return () => { active.abort(); stopCreate(); stopReorder(); stopOpen(); stopFollow(); stopTracking() }
  }, 'projectless-chat: Remote workspace projection')
}
