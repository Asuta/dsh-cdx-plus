function pathPlatform(value) {
  if (typeof value !== 'string') return;
  if (/^[A-Za-z]:[/\\]/.test(value)) return 'win32';
  if (/^\/(?![/\\])/.test(value)) return 'darwin';
}

/** Parse Chat metadata once. The Host receives the resulting absolute filesystem path. */
export function parseLocalPath(input, cwd) {
  if (typeof input !== 'string' || /[\u0000-\u001f\u007f]/.test(input)) throw new Error('invalid-path');
  let value = input.trim();
  // Chat line anchors are navigation metadata, not part of an on-disk name.
  value = value.replace(/#L\d+(?:-L?\d+)?$/, '');
  if (!value) throw new Error('invalid-path');
  if (/^file:/i.test(value)) {
    if (!/^file:(?:\/|[A-Za-z]:[/\\])/i.test(value)) throw new Error('invalid-path');
    let url; try { url = new URL(value); } catch { throw new Error('invalid-path'); }
    if (url.protocol !== 'file:' || (url.hostname && url.hostname !== 'localhost') || url.search || url.hash || url.username || url.password) throw new Error('non-local-path');
    if (/%(?:2f|5c)/i.test(url.pathname)) throw new Error('invalid-path');
    try { value = decodeURIComponent(url.pathname); } catch { throw new Error('invalid-path'); }
    value = value.replace(/^\/(?=[A-Za-z]:[/\\])/, '');
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(value) && !/^[a-z]:[/\\]/i.test(value)) {
    throw new Error('non-local-path');
  }
  // Do not contact UNC shares, extended devices, or scheme-relative web URLs.
  if (/^[/\\]{2}|^\\/.test(value)) throw new Error('non-local-path');
  const base = pathPlatform(cwd);
  const absolute = pathPlatform(value);
  if (absolute && base && absolute !== base) throw new Error('unresolved-path');
  if (absolute) return normalizeLocalPath(value, absolute);
  if (!base) throw new Error('unresolved-path');
  return normalizeLocalPath(cwd.replace(/[/\\]+$/, '') + '/' + value, base);
}

/** Validate an absolute path in the Host's own syntax, without interpreting it as a Chat link. */
export function normalizeLocalPath(value, platform) {
  if (!platform || pathPlatform(value) !== platform || /[\u0000-\u001f\u007f]/.test(value)) throw new Error('invalid-path');
  const windows = platform === 'win32';
  if (!windows && value.includes('\\')) throw new Error('invalid-path');
  const separator = windows ? '\\' : '/';
  const root = windows ? value.slice(0, 2) + separator : '/';
  const rest = windows ? value.slice(3).replace(/\//g, separator) : value.slice(1);
  const segments = [];
  for (const segment of rest.split(separator)) {
    if (!segment || segment === '.') continue;
    if (segment === '..') { if (!segments.length) throw new Error('invalid-path'); segments.pop(); continue; }
    if (windows && (/[<>:"|?*]/.test(segment) || /[. ]$/.test(segment) || /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(segment))) throw new Error('invalid-path');
    segments.push(segment);
  }
  return root + segments.join(separator);
}

// DSH 0.3 wraps remote replies in RemoteResult. Older services return the value directly.
function remoteValue(reply) {
  if (reply?.ok === undefined) return reply;
  return reply.ok === true ? reply.value : undefined;
}

export function createNativeOpener({ remote, cwd, available, inspectPath, notify }) {
  return async function openLocalPath(input) {
    try {
      const path = parseLocalPath(input, typeof cwd === 'function' ? cwd() : cwd);
      const capability = typeof available === 'function' ? await available() : available;
      if (remoteValue(capability) !== true || typeof remote?.openWorkspacePath !== 'function') throw new Error('native-unavailable');
      const info = await inspectPath(path);
      if (!info || !['file', 'directory'].includes(info.type)) throw new Error('path-not-found');
      // macOS applications are directories; opening one normally would launch it.
      const reveal = info.type === 'file' || (info.path.startsWith('/') && /\.app$/i.test(info.path));
      const result = await remote.openWorkspacePath({ path: info.path, ...(reveal ? { action: 'reveal' } : {}) });
      if (remoteValue(result)?.opened !== true) throw new Error('native-open-failed');
    } catch (error) {
      notify?.(error);
      throw error;
    }
  };
}
