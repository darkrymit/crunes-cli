// One rule for every map of settings that a config layer may extend — a block's permissions and a
// rune's vars: `key` replaces the value beneath it, `key-` removes entries from it, `key+` adds to
// it. Within a layer removal runs first, so a layer never removes what it adds itself.

const REGEX_ENTRY = /^\/(.+)\/(i?)$/

const isObject = v => v != null && typeof v === 'object' && !Array.isArray(v)
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b)

/** An entry written /…/ or /…/i is a regex; null for anything else. */
function regexOf(entry) {
  const m = typeof entry === 'string' ? REGEX_ENTRY.exec(entry) : null
  return m ? new RegExp(m[1], m[2]) : null
}

function matcher(entry) {
  const regex = regexOf(entry)
  return value => same(value, entry) || (regex !== null && typeof value === 'string' && regex.test(value))
}

const without = (list, removals) => {
  const matchers = removals.map(matcher)
  return list.filter(value => !matchers.some(matches => matches(value)))
}

const withAdded = (list, additions) => {
  const out = [...list]
  for (const value of additions) if (!out.some(v => same(v, value))) out.push(value)
  return out
}

/** A value with entries removed, then added. Undefined means there is no value yet. */
function apply(value, removals = [], additions, at) {
  let out = value
  if (Array.isArray(out)) out = without(out, removals)
  else if (isObject(out)) {
    const kept = new Set(without(Object.keys(out), removals))
    out = Object.fromEntries(Object.entries(out).filter(([key]) => kept.has(key)))
  } else if (out !== undefined) {
    throw new Error(`${at(additions === undefined ? '-' : '+')} — the value it extends is not a list or an object`)
  }
  if (additions === undefined) return out
  if (out === undefined) return Array.isArray(additions) ? withAdded([], additions) : { ...additions }
  if (Array.isArray(out) !== Array.isArray(additions)) {
    throw new Error(`${at('+')} — a list extends a list and an object extends an object`)
  }
  return Array.isArray(out) ? withAdded(out, additions) : { ...out, ...additions }
}

const OPERATOR = /[+-]$/
const nameOf = key => key.replace(OPERATOR, '')

/**
 * Combine two layers of a map, `over` on top. Where the value beneath is not known yet — a plugin's
 * defaults are read later — the operations stay pending as one `key-` and one `key+`.
 */
export function fold(base = {}, over = {}, where = '') {
  const out = { ...base }
  for (const name of new Set(Object.keys(over).map(nameOf))) {
    const add = `${name}+`
    const remove = `${name}-`
    if (name in over) {
      delete out[add]
      delete out[remove]
      out[name] = over[name]
      continue
    }
    const at = sign => `${where}["${name}${sign}"]`
    const removals = over[remove] ?? []
    if (name in out) {
      out[name] = apply(out[name], removals, over[add], at)
      continue
    }
    const additions = apply(out[add], removals, over[add], at)
    if (additions !== undefined) out[add] = additions
    if (removals.length) out[remove] = withAdded(out[remove] ?? [], removals)
  }
  return out
}

/** Resolve pending operations with nothing beneath them: `key+` is the value, `key-` removes nothing. */
export function settle(map = {}) {
  const out = {}
  for (const [key, value] of Object.entries(map)) {
    if (key.endsWith('-')) continue
    out[nameOf(key)] = value
  }
  return out
}

/** `over` applied to values that are fully known. */
export function overlay(base, over, where) {
  return settle(fold(settle(base), over, where))
}

/** The `key-` entries that match nothing in the value they would be removed from. */
export function unmatchedRemovals(value, removals) {
  const values = Array.isArray(value) ? value : isObject(value) ? Object.keys(value) : []
  return removals.filter(entry => !values.some(matcher(entry)))
}

/** Refuse what one layer can get wrong by itself. `where` names the map in the message. */
export function assertOperators(map, where) {
  for (const [key, value] of Object.entries(map)) {
    if (!OPERATOR.test(key)) continue
    const name = nameOf(key)
    if (name in map) {
      throw new Error(`${where} has both "${name}" and "${key}" — "${name}" replaces the inherited value, "${key}" changes it; use one`)
    }
    if (key.endsWith('+')) {
      if (!Array.isArray(value) && !isObject(value)) throw new Error(`${where}["${key}"] must be a list or an object`)
      continue
    }
    if (!Array.isArray(value)) throw new Error(`${where}["${key}"] must be a list of entries to remove`)
    for (const entry of value) {
      try { regexOf(entry) } catch (err) { throw new Error(`${where}["${key}"] — ${entry} is not a valid regex: ${err.message}`) }
    }
  }
}
