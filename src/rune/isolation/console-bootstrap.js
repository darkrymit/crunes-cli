// Console shim for the isolate. $__utils_console_emit is an ivm.Reference global
// set by the host before this module is evaluated.
// Shortcut: compact formatter (max depth 4, [Circular] guard); upgrade: if color/proxy parity is asked → vendor util.inspect-lite
const MAX_DEPTH = 4

function formatValue(val, depth = 0, seen = new Set()) {
  if (val === null) return 'null'
  if (val === undefined) return 'undefined'
  const t = typeof val
  if (t === 'string') return depth === 0 ? val : JSON.stringify(val)
  if (t === 'number' || t === 'boolean' || t === 'bigint' || t === 'symbol') return String(val)
  if (t === 'function') return `[Function${val.name ? `: ${val.name}` : ' (anonymous)'}]`
  if (val instanceof Error) return val.stack || `${val.name}: ${val.message}`
  if (val instanceof Date) return Number.isNaN(val.getTime()) ? 'Invalid Date' : val.toISOString()
  if (val instanceof RegExp) return val.toString()
  if (ArrayBuffer.isView(val)) {
    const name = val.constructor?.name || 'TypedArray'
    if (val instanceof DataView) return `DataView(${val.byteLength})`
    const preview = Array.from(val.slice(0, 16)).join(', ')
    return `${name}(${val.length}) [ ${preview}${val.length > 16 ? ', ...' : ''} ]`
  }
  if (seen.has(val)) return '[Circular]'
  if (depth >= MAX_DEPTH) return Array.isArray(val) ? '[Array]' : `[${val.constructor?.name || 'Object'}]`
  seen.add(val)
  try {
    if (Array.isArray(val)) {
      if (val.length === 0) return '[]'
      return `[ ${val.map(v => formatValue(v, depth + 1, seen)).join(', ')} ]`
    }
    if (val instanceof Map) {
      if (val.size === 0) return 'Map(0) {}'
      const entries = [...val.entries()].map(([k, v]) => `${formatValue(k, depth + 1, seen)} => ${formatValue(v, depth + 1, seen)}`)
      return `Map(${val.size}) { ${entries.join(', ')} }`
    }
    if (val instanceof Set) {
      if (val.size === 0) return 'Set(0) {}'
      const items = [...val.values()].map(v => formatValue(v, depth + 1, seen))
      return `Set(${val.size}) { ${items.join(', ')} }`
    }
    const keys = Object.keys(val)
    const tag = val.constructor && val.constructor !== Object ? `${val.constructor.name} ` : ''
    if (keys.length === 0) return `${tag}{}`
    const pairs = keys.map(k => `${k}: ${formatValue(val[k], depth + 1, seen)}`)
    return `${tag}{ ${pairs.join(', ')} }`
  } finally {
    seen.delete(val)
  }
}

globalThis.console = {
  log:   (...a) => $__utils_console_emit.applyIgnored(undefined, ['log',   ...a.map(v => formatValue(v))]),
  warn:  (...a) => $__utils_console_emit.applyIgnored(undefined, ['warn',  ...a.map(v => formatValue(v))]),
  error: (...a) => $__utils_console_emit.applyIgnored(undefined, ['error', ...a.map(v => formatValue(v))]),
}

globalThis.logger = {
  info:  (msg, meta) => $__utils_logger_emit.applySync(undefined, ['info',  msg, meta ?? null], { arguments: { copy: true } }),
  warn:  (msg, meta) => $__utils_logger_emit.applySync(undefined, ['warn',  msg, meta ?? null], { arguments: { copy: true } }),
  error: (msg, meta) => $__utils_logger_emit.applySync(undefined, ['error', msg, meta ?? null], { arguments: { copy: true } }),
  debug: (msg, meta) => $__utils_logger_emit.applySync(undefined, ['debug', msg, meta ?? null], { arguments: { copy: true } }),
}
