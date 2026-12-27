import { closestMatch } from '../../shared/closest-match.js'

const WITH_VALUE = [
  'fs.read', 'fs.write', 'fs.exists', 'fs.glob',
  'shell.run', 'shell.job.start',
  'rune.run', 'rune.repl', 'rune.job.start',
  'http.fetch', 'http.server', 'ws.client', 'ws.server',
  'env.read',
  'cache.read', 'cache.write', 'sqlite.read', 'sqlite.write',
]
const WITHOUT_VALUE = [
  'rune.job.kill', 'rune.job.exists', 'rune.job.read', 'rune.job.write',
  'shell.job.kill', 'shell.job.exists', 'shell.job.read', 'shell.job.write',
  'notify.send',
]
export const CAPABILITIES = [...WITH_VALUE, ...WITHOUT_VALUE]

const ANYTHING = /^\*+$/
/** A whole disk or home folder, or every path wherever it is. */
const ANY_PATH = /^(\*\*(\/\*+)?|(\/|[a-z]:\/|~\/)\*\*(\/\*+)?)$/i
const WHOLE_PROJECT = /^(\.\/|@project\/)?\*\*(\/\*+)?$/

/** What a very wide rule lets a rune do, or null when the rule is reasonably narrow. */
function wideMeaning(capability, value) {
  const path = value.replace(/\\/g, '/')
  switch (capability) {
    case 'fs.read':
      return ANYTHING.test(path) || ANY_PATH.test(path) ? 'read any file it can reach, outside this project too' : null
    case 'fs.write':
      if (ANYTHING.test(path) || ANY_PATH.test(path)) return 'change or delete any file it can reach, outside this project too'
      return WHOLE_PROJECT.test(path) ? "change every file in this project, including crunes' own config" : null
    case 'shell.run':
    case 'shell.job.start':
      return ANYTHING.test(value) ? 'run any command on this computer' : null
    case 'http.fetch':
      return ANYTHING.test(value) || /^[^:]*::(https?:\/\/)?\*+(\/\*+)?$/i.test(value) ? 'send data to any website' : null
    case 'env.read':
      return ANYTHING.test(value) ? 'read every environment variable, passwords and keys included' : null
    default:
      return null
  }
}

/**
 * Whether a single permission rule is misspelled or missing its value, or null when valid.
 * @param {string} grant
 * @param {string[]} libraries names of installed libraries, whose permissions start with them
 * @returns {string | null}
 */
export function grantMistake(grant, libraries = []) {
  if (grant === '*' || grant === '*:*') return null
  const colon = grant.indexOf(':')
  const capability = colon === -1 ? grant : grant.slice(0, colon)
  const value = colon === -1 ? '' : grant.slice(colon + 1)

  const ofLibrary = libraries.some(name => capability.startsWith(`${name}.`))
  if (!ofLibrary && !CAPABILITIES.includes(capability)) {
    const suggestion = closestMatch(capability, CAPABILITIES)
    return `"${capability}" is not a permission crunes knows, so this rule has no effect.${suggestion ? ` Did you mean "${suggestion}"?` : ` Known: ${CAPABILITIES.join(', ')}.`}`
  }
  if ((ofLibrary || WITH_VALUE.includes(capability)) && value === '') {
    return `"${capability}" needs a value after a colon, such as "${capability}:…", so this rule has no effect.`
  }
  return null
}

/**
 * Collect misspelled or malformed rules in an effective `{ allow, deny }` map.
 * @returns {string[]}
 */
export function collectEffectiveMistakes(effective, where, libraries = []) {
  const out = []
  for (const kind of ['allow', 'deny']) {
    for (const grant of effective?.[kind] ?? []) {
      const mistake = grantMistake(grant, libraries)
      if (mistake) out.push(`${where}.${kind}: ${mistake}`)
    }
  }
  return out
}

/**
 * Warn on stderr for misspelled or malformed rules in `effective`.
 * Loads installed library names only when a rule isn't a known core capability (zero I/O on normal runs).
 */
export async function warnPermissionMistakes(effective, where) {
  const raw = collectEffectiveMistakes(effective, where, [])
  if (raw.length === 0) return
  let libraries = []
  try {
    const [{ loadRegistry }, { shortName }] = await Promise.all([
      import('../../package/registry.js'),
      import('../../package/kinds.js'),
    ])
    libraries = Object.keys((await loadRegistry()).libraries ?? {}).map(shortName)
  } catch { /* ignore unreadable registry */ }
  const { output } = await import('../../shared/output.js')
  for (const msg of collectEffectiveMistakes(effective, where, libraries)) {
    output.warn(msg)
  }
}

/**
 * What to tell someone adding a permission rule: that it is misspelled and will never match, or
 * that it allows a great deal. Advice only, the rule is added either way.
 * @param {string[]} libraries names of the installed libraries, whose permissions start with them
 * @returns {string[]}
 */
export function grantWarnings(grant, kind = 'allow', libraries = []) {
  if (grant === '*' || grant === '*:*') {
    return kind === 'allow' ? [`"${grant}" lets this rune do everything: any file, any command, any website.`] : []
  }
  const mistake = grantMistake(grant, libraries)
  if (mistake) return [mistake]
  if (kind !== 'allow') return []
  const colon = grant.indexOf(':')
  const capability = colon === -1 ? grant : grant.slice(0, colon)
  const value = colon === -1 ? '' : grant.slice(colon + 1)
  const meaning = wideMeaning(capability, value)
  return meaning ? [`"${grant}" lets this rune ${meaning}. A narrower rule is safer.`] : []
}
