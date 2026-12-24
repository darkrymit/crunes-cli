// THIS FILE MUST DECLARE ZERO IMPORTS: utils-bootstrap.js takes it into the sandbox bundle.

const FLAG_SHORT = /^-([a-zA-Z])$/
const FLAG_LONG  = /^--([a-zA-Z][a-zA-Z0-9-]*)(?:\s+<([a-zA-Z0-9_-]+)>|\s+\[([a-zA-Z0-9_-]+)\])?$/

/** The name in `args` of an option given as `--<flag>`: dry-run is dryRun. The same rule as yargs-parser's. */
export function argName(flag) {
  if (!flag.includes('-')) return flag
  const mixedCase = flag !== flag.toLowerCase() && flag !== flag.toUpperCase()
  return (mixedCase ? flag : flag.toLowerCase()).replace(/-+(.)?/g, (_, c) => (c ?? '').toUpperCase())
}

/**
 * What an option's flags say: `key`, its one name in `args`; `flag`, as written after the hyphens;
 * `alias`, its short form; `type`; and `negated` for --no-<name>, whose key is that of <name>.
 */
export function parseFlags(flagStr) {
  const parts = flagStr.split(',').map(s => s.trim())
  let short = undefined
  let long  = null
  let type  = 'boolean'

  for (const part of parts) {
    const sm = part.match(FLAG_SHORT)
    if (sm) { short = sm[1]; continue }
    const lm = part.match(FLAG_LONG)
    if (lm) {
      long = lm[1]
      if (lm[2] || lm[3]) {
        const t = (lm[2] || lm[3]).toLowerCase()
        type = t === 'number' ? 'number' : 'string'
      }
    }
  }

  const flag = long ?? short
  if (!flag) throw new Error(`invalid flag spec "${flagStr}"`)
  const negated = type === 'boolean' && /^no-./.test(flag)
  return { key: argName(negated ? flag.slice(3) : flag), flag, alias: short, type, negated }
}
