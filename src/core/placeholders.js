// Placeholders in config values: ${env:NAME}, ${env:NAME:-default} and ${vars:name}. They are filled
// once every layer is merged, when a rune is about to run — so a layer extends or removes a rule as
// it was written, and an unset variable affects only the runes that use it. $${ writes a literal ${.

const TOKEN = /\$\$\{|\$\{([^}]*)\}/g
const ENV = /^env:([^:]+)(?::-([\s\S]*))?$/
const VARS = /^vars:(.+)$/
const PATTERN_CHARS = /[*?[\]{}()!|]|::/

/** Names of the vars that hold an env value, kept beside the filled vars for expandRules. */
const FROM_ENV = Symbol('crunes.fromEnv')

class MissingEnv extends Error {
  constructor(name) {
    super(`${name} is not set`)
    this.variable = name
  }
}

function parseToken(inner) {
  const env = ENV.exec(inner)
  if (env) return { env: env[1], fallback: env[2] }
  const vars = VARS.exec(inner)
  if (vars) return { vars: vars[1] }
  const meant = /^\w+$/.test(inner) ? `\${env:${inner}}` : '${env:NAME} or ${vars:name}'
  throw new Error(`\${${inner}} is not a placeholder — write ${meant}, or $\${ for a literal \${`)
}

/** Text split into literal strings and placeholders. */
function parse(text) {
  const parts = []
  let last = 0
  for (const match of text.matchAll(TOKEN)) {
    parts.push(text.slice(last, match.index))
    parts.push(match[1] === undefined ? '${' : parseToken(match[1]))
    last = match.index + match[0].length
  }
  parts.push(text.slice(last))
  return parts
}

/** Every text the parts give, one per combination where a placeholder has several values. */
function fill(text, valuesOf) {
  return parse(text).reduce(
    (heads, part) => {
      const values = typeof part === 'string' ? [part] : valuesOf(part)
      return heads.flatMap(head => values.map(value => head + value))
    },
    ['']
  )
}

function readEnv({ env: name, fallback }, env) {
  if (env[name]) return { value: env[name], given: true }
  if (fallback !== undefined) return { value: fallback, given: false }
  throw new MissingEnv(name)
}

function readVar(name, vars) {
  if (!Object.hasOwn(vars, name)) throw new Error(`there is no var "${name}"`)
  const values = Array.isArray(vars[name]) ? vars[name] : [vars[name]]
  if (values.some(value => value === null || typeof value === 'object')) {
    throw new Error(`var "${name}" must be text or a list of text to be used in a placeholder`)
  }
  return values.map(String)
}

/** An env value written as a rule writes paths, refused where it would act as a pattern. */
function asRuleText(value, name) {
  if (PATTERN_CHARS.test(value)) throw new Error(`the value of ${name} contains pattern characters, which would change what the rule matches`)
  return value.replace(/\\/g, '/').replace(/\/+$/, '')
}

/**
 * Permission rules with their placeholders filled; a list var gives one rule per entry.
 * An allow rule whose env value is missing grants nothing and is returned in `skipped`. A deny rule
 * is refused instead, because dropping it would allow what it was written to stop.
 */
export function expandRules(rules = [], { vars = {}, kind, where, env = process.env }) {
  const out = []
  const skipped = []
  const notEmpty = (value, name) => {
    if (value === '') throw new MissingEnv(name)
    return value
  }
  const valuesOf = part => {
    if (part.env) {
      const { value, given } = readEnv(part, env)
      return [given ? asRuleText(value, part.env) : notEmpty(value, part.env)]
    }
    const values = readVar(part.vars, vars)
    if (values.includes('')) throw new Error(`var "${part.vars}" is empty`)
    return vars[FROM_ENV]?.has(part.vars) ? values.map(value => asRuleText(value, `var "${part.vars}"`)) : values
  }
  for (const rule of rules) {
    try {
      out.push(...fill(rule, valuesOf))
    } catch (err) {
      if (err instanceof MissingEnv && kind === 'allow') skipped.push({ rule, name: err.variable })
      else throw new Error(`${where}.${kind}: "${rule}" — ${err.message}`)
    }
  }
  return { rules: out, skipped }
}

/** Vars with env placeholders filled, at any depth. */
export function expandVars(vars = {}, { where, env = process.env }) {
  const fromEnv = new Set()
  const walk = (value, name) => {
    if (typeof value === 'string') {
      return fill(value, part => {
        if (part.vars) throw new Error('a var cannot use another var')
        fromEnv.add(name)
        return [readEnv(part, env).value]
      })[0]
    }
    if (Array.isArray(value)) return value.map(item => walk(item, name))
    if (value !== null && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, walk(item, name)]))
    }
    return value
  }
  const out = {}
  for (const [name, value] of Object.entries(vars)) {
    try { out[name] = walk(value, name) } catch (err) { throw new Error(`${where}.vars["${name}"] — ${err.message}`) }
  }
  if (fromEnv.size) out[FROM_ENV] = fromEnv
  return out
}

/** A command's fixed arguments; a list var gives one argument per entry. */
export function expandArgv(argv = [], { vars = {}, where, env = process.env }) {
  try {
    return argv.flatMap(arg => fill(arg, part => part.env ? [readEnv(part, env).value] : readVar(part.vars, vars)))
  } catch (err) {
    throw new Error(`${where}.run.argv — ${err.message}`)
  }
}

/** One text, such as a folder. A list var has no meaning in it. */
export function expandText(text, { vars = {}, where, env = process.env }) {
  let values
  try {
    values = fill(text, part => part.env ? [readEnv(part, env).value] : readVar(part.vars, vars))
  } catch (err) {
    throw new Error(`${where} — ${err.message}`)
  }
  if (values.length !== 1) throw new Error(`${where} — a list var cannot be used here`)
  return values[0]
}

/** Refuse placeholders that can never be filled. `only: 'env'` refuses ${vars:…} as well. */
export function assertPlaceholders(value, at, { only } = {}) {
  if (typeof value === 'string') {
    let parts
    try { parts = parse(value) } catch (err) { throw new Error(`${at} — ${err.message}`) }
    const nested = only === 'env' && parts.find(part => part.vars)
    if (nested) throw new Error(`${at} — \${vars:${nested.vars}} cannot be used here: a var cannot use another var`)
  } else if (value !== null && typeof value === 'object') {
    for (const item of Object.values(value)) assertPlaceholders(item, at, { only })
  }
}

/** Whether a value reads the environment, at any depth. */
export function usesEnv(value) {
  if (typeof value === 'string') return parse(value).some(part => part.env)
  return value !== null && typeof value === 'object' && Object.values(value).some(usesEnv)
}
