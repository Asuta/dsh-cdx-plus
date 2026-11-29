import { open, stat } from 'node:fs/promises'
import { basename, isAbsolute } from 'node:path'
import { setImmediate as yieldToHost } from 'node:timers/promises'
import { zstdDecompressSync } from 'node:zlib'

const maxFile = 32 * 1024 * 1024
const maxFrame = 32 * 1024 * 1024
const maxDecoded = 256 * 1024 * 1024
const packedV0 = new Map([['text-chunks', 'texts'], ['reasoning-chunks', 'texts'], ['tool-call-chunks', 'args']])
const stamp = info => [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':')
const cacheLimit = 8192, diskLimit = 2 * 1024 * 1024
const validHint = value => typeof value?.path === 'string' && isAbsolute(value.path)
  && typeof value.source === 'string' && typeof value.revision === 'string' && typeof value.stamp === 'string'
  && Array.isArray(value.directories) && value.directories.every(path => typeof path === 'string' && isAbsolute(path))
  && (value.title === undefined || typeof value.title === 'string')
const cacheSpec = { name: 'dsh_worktree_directory_hints', version: 1, tables: {}, global: {
  initial: [], schema: { parse: value => Array.isArray(value) && value.length <= cacheLimit ? value.filter(validHint) : [] },
} }

export function createDirectoryHintCache(ctx) {
  const entries = new Map()
  let opening, writing = Promise.resolve(), dirty = false
  return {
    async load() {
      await (opening ??= (async () => {
        try {
          const domain = await ctx.storageDomain.open(cacheSpec)
          for (const entry of domain.global.get()) entries.set(entry.path, entry)
          return domain
        } catch { /* Optional derived data. Rebuild it if it is unavailable. */ }
      })())
    },
    async read(snapshot, signal) {
      const previous = entries.get(snapshot.location?.path)
      const hints = await readDirectoryHints(snapshot, previous, signal)
      if (!hints || hints === previous) return hints
      entries.delete(hints.path)
      entries.set(hints.path, hints)
      if (entries.size > cacheLimit) entries.delete(entries.keys().next().value)
      dirty = true
      return hints
    },
    async flush() {
      if (!dirty) return writing
      dirty = false
      const values = []
      let bytes = 2
      for (const entry of [...entries.values()].reverse()) {
        const size = Buffer.byteLength(JSON.stringify(entry)) + 1
        if (bytes + size > diskLimit) continue
        bytes += size
        values.push(entry)
      }
      writing = writing.then(async () => {
        const domain = await opening
        await domain?.global.set(values.reverse())
      }).catch(() => { dirty = true })
      await writing
    },
    async close() {
      await writing
      await (await opening)?.close()
    },
  }
}

// Node's Zstd API can return plaintext from an incomplete frame and only reads
// one frame per call. Limit it to one structurally complete frame and leave
// checksum validation (when present) to the decoder.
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

/** Directory hints may exclude a log only if none of its recorded directories match.
 * A candidate (or an unfamiliar artifact) still goes through the host reader. */
export async function readDirectoryHints(snapshot, previous, signal) {
  const { header, location, formatStatus } = snapshot
  if (header.version !== 4 || location?.kind !== 'jsonl' || typeof snapshot.revision !== 'string') return
  // The host projects legacy headers to the current logical format, so the
  // selected filename and format status identify the physical codec.
  const path = location.path
  const filename = basename(path)
  const compressed = filename.endsWith('.zstd')
  const physical = compressed ? filename.slice(0, -5) : filename
  const legacy = formatStatus === 'migration-required' && physical === 'session.jsonl'
  if (!legacy && !(formatStatus === 'current' && physical === 'session.v4.jsonl')) return
  const source = JSON.stringify([header.id, header.cwd, header.createdAt, physical])
  if (previous?.path === path && previous.revision === snapshot.revision && previous.source === source) {
    const info = await stat(path, { bigint: true })
    if (info.isFile() && Number(info.size) === snapshot.sizeBytes && stamp(info) === previous.stamp) return previous
  }
  const handle = await open(path, 'r')
  try {
    const info = await handle.stat({ bigint: true })
    const revision = stamp(info)
    if (!info.isFile() || info.size <= 0n || info.size > BigInt(maxFile) || Number(info.size) !== snapshot.sizeBytes) return
    const bytes = Buffer.alloc(Number(info.size))
    if ((await handle.read(bytes, 0, bytes.length, 0)).bytesRead !== bytes.length) return
    if (stamp(await handle.stat({ bigint: true })) !== revision) return
    const directories = new Set()
    let first = true, seq = 0, title, decoded = 0, resumeAt = performance.now() + 8
    for (let start = 0; start < bytes.length;) {
      signal.throwIfAborted()
      const end = compressed ? frameEnd(bytes, start) : bytes.length
      const chunk = compressed ? zstdDecompressSync(bytes.subarray(start, end), {
        chunkSize: 4096, maxOutputLength: Math.min(maxFrame, maxDecoded - decoded),
      }) : bytes
      decoded += chunk.length
      if (decoded >= maxDecoded || chunk.at(-1) !== 10) return
      for (let line = 0; line < chunk.length;) {
        const next = chunk.indexOf(10, line)
        const row = JSON.parse(chunk.toString('utf8', line, next))
        line = next + 1
        if (first) {
          if (row?.type !== 'session' || row.version !== (legacy ? 0 : 4) || row.id !== header.id || row.cwd !== header.cwd
            || row.createdAt !== header.createdAt || compressed && line !== chunk.length) return
          first = false
        } else {
          // The v0 migration expands these runs to assistant/chunk events only.
          // Directory changes pass through the released v0-to-v4 migrations unchanged.
          const packed = legacy && packedV0.get(row?.type)
          if (packed) {
            const payload = row.data?.[packed], gaps = row.data?.dt
            if (row.seq0 !== seq || !Number.isSafeInteger(row.time0) || !Array.isArray(payload) || !payload.length
              || !payload.every(value => typeof value === 'string') || !Array.isArray(gaps) || gaps.length !== payload.length - 1
              || !gaps.every(Number.isSafeInteger)) return
            seq += payload.length
          } else {
            if (typeof row?.type !== 'string' || row.seq !== seq++ || !Number.isSafeInteger(row.time) || !Object.hasOwn(row, 'data')) return
            if (row.type === 'working-directory/change') {
              if (typeof row.data?.cwd !== 'string' || !isAbsolute(row.data.cwd)) return
              directories.add(row.data.cwd)
            } else if (row.type === 'session/title' && typeof row.data?.title === 'string') title = row.data.title
          }
        }
        if (performance.now() >= resumeAt) {
          await yieldToHost(undefined, { signal })
          resumeAt = performance.now() + 8
        }
      }
      start = end
    }
    return { path, source, revision: snapshot.revision, stamp: revision, directories: [...directories], ...(title === undefined ? {} : { title }) }
  } finally { await handle.close() }
}
