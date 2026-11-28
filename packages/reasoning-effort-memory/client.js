window.__ModuleLoader__.load({
  id: 'dsh-asuta-reasoning-effort-memory',
  factory() {
    const STORAGE_KEY = 'reasoning-effort-memory:v1'
    function read() {
      try {
        const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')
        return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
      } catch { return {} }
    }
    function write(value) {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(value)) } catch (error) { console.warn('reasoning-effort-memory: could not persist preferences', error) }
    }
    function keyOf(selection) {
      return typeof selection?.provider === 'string' && typeof selection?.model === 'string'
        ? JSON.stringify([selection.provider, selection.model]) : null
    }
    function preferredEffort(reasoning) {
      const efforts = reasoning?.efforts ?? []
      return (efforts.find(level => level.id === 'high') ?? efforts.find(level => level.id !== 'default'))?.id
    }
    function withEffort(selection, effort) {
      const { reasoningEffort, ...route } = selection
      return effort == null ? route : { ...route, reasoningEffort: effort }
    }
    function modelOf(state, selection) {
      return state.groups.find(group => group.id === selection.provider)?.models.find(model => model.id === selection.model)
    }
    return {
      inject: ['remote', 'remote.session', 'sessions', 'modelDirectories'],
      apply(ctx) {
        ctx.effect(() => {
          const sessionRemote = ctx.remote.session
          const owner = sessionRemote?.[Symbol.for('cordis.original')]
          const descriptor = owner && Object.getOwnPropertyDescriptor(owner, 'selectModel')
          if (!descriptor?.configurable || typeof descriptor.get !== 'function') return
          const promptDescriptor = Object.getOwnPropertyDescriptor(owner, 'prompt')
          const locks = new Map()
          const directoryFor = id => {
            try { return ctx.modelDirectories.directoryFor(id) } catch { return undefined }
          }
          function remember(key, effort) { write({ ...read(), [key]: effort ?? null }) }
          function serialize(id, operation) {
            const result = (locks.get(id) ?? Promise.resolve()).then(operation)
            const settled = result.catch(() => {})
            locks.set(id, settled)
            void settled.then(() => { if (locks.get(id) === settled) locks.delete(id) })
            return result
          }
          const projection = session => session?.projections.faceOf('modelSelection').getSnapshot()
          function wrappedGetter() {
            const select = descriptor.get.call(this)
            return function(selection, ...rest) {
              const key = keyOf(selection)
              if (!key) return select.call(this, selection, ...rest)
              return serialize(selection.sessionId, async () => {
                const directory = directoryFor(selection.sessionId)
                const session = ctx.sessions.binding(selection.sessionId)?.session
                const state = directory?.store.getSnapshot()
                const current = projection(session)?.next ?? state?.current
                const remembered = read()
                let outgoing = selection
                if (key !== keyOf(current)) {
                  if (Object.hasOwn(remembered, key)) outgoing = withEffort(selection, remembered[key])
                  else {
                    const model = state && modelOf(state, selection)
                    // Native model switches submit the catalog default. A caller-supplied
                    // different effort is already an explicit choice.
                    if (model && (selection.reasoningEffort === undefined || selection.reasoningEffort === model.reasoning?.defaultEffort)) {
                      outgoing = withEffort(selection, preferredEffort(model.reasoning))
                    }
                  }
                }
                const result = await select.call(this, outgoing, ...rest)
                if (result?.ok === true) remember(key, result.value?.selected?.reasoningEffort ?? outgoing.reasoningEffort)
                return result
              })
            }
          }
          function wrappedPromptGetter() {
            const prompt = promptDescriptor.get.call(this)
            return async function(request, ...args) {
              const id = request?.sessionId
              if (!id || !request.content?.length || request.mode !== 'queue') return prompt.call(this, request, ...args)
              await serialize(id, async () => {
                try {
                  const signal = args[0]
                  const session = ctx.sessions.binding(id)?.session
                  const snapshot = session?.getSnapshot()
                  const selected = projection(session)
                  if (!signal?.aborted && request.requestId && snapshot?.blank && !snapshot.subagent && !snapshot.removed
                    && selected?.next === null && selected.lastUsed === null) {
                    const remembered = read()
                    if (Object.keys(remembered).length) {
                      const directory = directoryFor(id)
                      const current = directory?.store.getSnapshot().current ?? (await directory?.load())?.current
                      const key = keyOf(current)
                      if (key && Object.hasOwn(remembered, key)) {
                        const preference = { provider: current.provider, model: current.model, effort: remembered[key] }
                        const timeout = AbortSignal.timeout(2000)
                        await fetch('/reasoning-effort-memory/first-prompt', {
                          method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
                          body: JSON.stringify({ sessionId: id, requestId: request.requestId, preference }),
                          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
                        })
                      }
                    }
                  }
                } catch { /* A preference lookup must not prevent the native send. */ }
              })
              return prompt.call(this, request, ...args)
            }
          }
          try { Object.defineProperty(owner, 'selectModel', { ...descriptor, get: wrappedGetter }) }
          catch (error) { console.warn('reasoning-effort-memory: model selector is not patchable', error); return }
          if (promptDescriptor?.configurable && typeof promptDescriptor.get === 'function') {
            try { Object.defineProperty(owner, 'prompt', { ...promptDescriptor, get: wrappedPromptGetter }) }
            catch (error) { console.warn('reasoning-effort-memory: first prompt is not patchable', error) }
          }
          return () => {
            if (Object.getOwnPropertyDescriptor(owner, 'selectModel')?.get === wrappedGetter) Object.defineProperty(owner, 'selectModel', descriptor)
            if (Object.getOwnPropertyDescriptor(owner, 'prompt')?.get === wrappedPromptGetter) Object.defineProperty(owner, 'prompt', promptDescriptor)
          }
        }, 'reasoning-effort-memory: model preference persistence')
      },
    }
  },
})
