import { closestMatch } from '../../cli/argv.js'

const WITH_VALUE = [
  'fs.read', 'fs.write', 'fs.exists', 'fs.glob',
  'shell.run', 'shell.job.start',
  'rune.run', 'rune.repl', 'rune.job.start',
  'http.fetch', 'http.server', 'ws.client', 'ws.server',
  'env.read', 'db.connect',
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
    case 'db.connect':
      return ANYTHING.test(value) ? 'connect to any database' : null
    default:
      return null
  }
}

/**
 * What to tell someone adding a permission rule: that it is misspelled and will never match, or
 * that it allows a great deal. Advice only, the rule is added either way.
 * @param {string[]} extensions names of the installed extensions, whose permissions start with them
 * @returns {string[]}
 */
export function grantWarnings(grant, kind = 'allow', extensions = []) {
  if (grant === '*' || grant === '*:*') {
    return kind === 'allow' ? [`"${grant}" lets this rune do everything: any file, any command, any website.`] : []
  }
  const colon = grant.indexOf(':')
  const capability = colon === -1 ? grant : grant.slice(0, colon)
  const value = colon === -1 ? '' : grant.slice(colon + 1)

  const ofExtension = extensions.some(name => capability.startsWith(`${name}.`))
  if (!ofExtension && !CAPABILITIES.includes(capability)) {
    const suggestion = closestMatch(capability, CAPABILITIES)
    return [`"${capability}" is not a permission crunes knows, so this rule has no effect.${suggestion ? ` Did you mean "${suggestion}"?` : ` Known: ${CAPABILITIES.join(', ')}.`}`]
  }
  if ((ofExtension || WITH_VALUE.includes(capability)) && value === '') {
    return [`"${capability}" needs a value after a colon, such as "${capability}:…", so this rule has no effect.`]
  }
  if (kind !== 'allow') return []
  const meaning = wideMeaning(capability, value)
  return meaning ? [`"${grant}" lets this rune ${meaning}. A narrower rule is safer.`] : []
}
