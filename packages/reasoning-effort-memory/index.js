export const inject = ['sessionController', 'llm', 'webServer', 'connection']

const preferencePath = '/reasoning-effort-memory/first-prompt'
const preferenceTtl = 30_000
const maxPreferences = 256
const shortString = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max
const requestKey = (sessionId, requestId) => JSON.stringify([sessionId, requestId])

function untouched(agent) {
  return !agent.session.requestHeader() && !agent.session.snapshotEvents().some(({ type }) =>
    type === 'model/selection' || type === 'turn/start' || type === 'agent/inbox/spliced' || type === 'user/message')
}

function sameRoute(a, b) {
  return a?.provider === b.provider && a?.model === b.model
}

export function apply(ctx) {
  ctx.effect(() => {
    const { commands, agents } = ctx.sessionController
    const prompt = commands?.prompt
    if (typeof prompt !== 'function' || typeof commands.resolveAgent !== 'function'
      || typeof agents?.serializeImageAdmission !== 'function') return
    const preferences = new Map()
    const unregister = ctx.webServer.register({
      kind: 'exact', path: preferencePath,
      async handler(req, res, peer) {
        const end = status => { res.statusCode = status; res.setHeader('cache-control', 'no-store'); res.end() }
        const admission = peer === undefined ? ctx.connection.admit(req) : { peer }
        if (admission.peer?.principal.kind !== 'owner') return end(admission.rejection ?? 403)
        if (req.method !== 'POST') return end(405)
        if (req.headers['content-type'] !== 'application/json') return end(415)
        try {
          const chunks = []
          let size = 0
          for await (const chunk of req) {
            size += chunk.length
            if (size > 4096) return end(413)
            chunks.push(chunk)
          }
          const { sessionId, requestId, preference } = JSON.parse(Buffer.concat(chunks).toString('utf8'))
          if (!shortString(sessionId, 256) || !shortString(requestId, 128) || !shortString(preference?.provider, 256)
            || !shortString(preference.model, 1024) || (preference.effort !== null && !shortString(preference.effort, 128))) return end(400)
          const now = Date.now(), key = requestKey(sessionId, requestId)
          for (const [id, entry] of preferences) if (entry.expires <= now) preferences.delete(id)
          preferences.delete(key)
          if (preferences.size >= maxPreferences) preferences.delete(preferences.keys().next().value)
          preferences.set(key, { preference, expires: now + preferenceTtl })
          return end(204)
        } catch { return end(400) }
      },
    })

    async function promptWithEffort(request, source) {
      if (source.kind === 'user' && source.principal === undefined && request.mode === 'queue') {
        const key = requestKey(request.sessionId, request.requestId)
        const entry = preferences.get(key)
        preferences.delete(key)
        const preference = entry?.expires > Date.now() ? entry.preference : undefined
        try {
          const agent = await commands.resolveAgent(request.sessionId)
          // Use the same gate as manual selection. Release it before native
          // prompt admission, which takes this gate again for image prompts.
          await agents.serializeImageAdmission(agent, async () => {
            if (!untouched(agent)) return
            const current = agent.model.current()
            if (!current) return
            const { provider, model } = current
            const { reasoning } = await ctx.llm.resolveModelInfo(provider, model)
            const efforts = reasoning?.efforts ?? []
            const saved = preference && sameRoute(preference, current) ? preference.effort : undefined
            const preferred = (efforts.find(level => level.id === 'high') ?? efforts.find(level => level.id !== 'default'))?.id
            const effort = saved === null ? undefined : efforts.some(level => level.id === saved) ? saved : preferred
            if (effort === current.reasoningEffort) return
            const selection = { provider, model, ...(effort === undefined ? {} : { reasoningEffort: effort }) }
            await ctx.llm.resolveCallConfig(selection)
            if (untouched(agent) && sameRoute(agent.model.current(), current)) agent.model.select(selection)
          })
        } catch { /* An unavailable preference must not prevent the native send. */ }
      }
      return prompt.call(this, request, source)
    }

    const previous = Object.getOwnPropertyDescriptor(commands, 'prompt')
    Object.defineProperty(commands, 'prompt', { value: promptWithEffort, configurable: true, writable: true })
    return () => {
      unregister()
      preferences.clear()
      if (commands.prompt !== promptWithEffort) return
      if (previous) Object.defineProperty(commands, 'prompt', previous)
      else delete commands.prompt
    }
  }, 'reasoning-effort-memory: session-local first prompt')
}
