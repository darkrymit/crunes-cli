import Mustache from 'mustache'

/**
 * Values whose names depend on the project, such as the commands a rune has here. A section may ask
 * for a name that is not there, which leaves it out; any other missing name is an error.
 */
const OPEN = Symbol('open')
export const open = values => Object.defineProperty({ ...values }, OPEN, { value: true })

const MISSING = Symbol('missing')

/** Follow a dotted name. A key may hold dots itself, as the names of vars do, so longer keys win. */
function follow(value, parts) {
  if (!parts.length) return value
  if (value === null || typeof value !== 'object') return MISSING
  for (let n = parts.length; n > 0; n--) {
    const key = parts.slice(0, n).join('.')
    if (Object.hasOwn(value, key)) return follow(value[key], parts.slice(n))
  }
  return value[OPEN] ? undefined : MISSING
}

const beginsIn = (view, parts) => parts.some((_, n) => Object.hasOwn(view, parts.slice(0, n + 1).join('.')))

/** Mustache, except that a name nobody provides is an error on every level, never an empty text. */
class StrictContext extends Mustache.Context {
  push(view) { return new StrictContext(view, this) }
  lookup(name) {
    if (name === '.') return this.view
    const parts = name.split('.')
    let optional = false
    for (let context = this; context; context = context.parent) {
      const value = follow(context.view, parts)
      if (value === undefined && !beginsIn(context.view, parts)) optional = true // an outer part may still know it
      else if (value !== MISSING) return value
    }
    if (optional) return undefined
    throw new Error(`no value for {{${name}}}`)
  }
}

class StrictWriter extends Mustache.Writer {
  unescapedValue(token, context) {
    const value = context.lookup(token[1])
    if (value === undefined || value === null) throw new Error(`no value for {{${token[1]}}}`)
    return String(value)
  }
  escapedValue(token, context) { return this.unescapedValue(token, context) }
  renderPartial(token) { throw new Error(`{{>${token[1]}}}: a page cannot include another`) }
}

const writer = new StrictWriter()

/** The text with the values filled in. Nothing is escaped, because it is Markdown and not HTML. */
export const render = (text, values) => writer.render(text, new StrictContext(values))

/** The names a text asks for, so that only those have to be found out. */
export function namesIn(text) {
  const names = new Set()
  const visit = tokens => {
    for (const [type, name, , , inner] of tokens) {
      if (!['name', '&', '#', '^'].includes(type)) continue
      names.add(name)
      if (inner) visit(inner)
    }
  }
  visit(writer.parse(text))
  return names
}

/** The first of two steps: fills in {{x}} and leaves {{x}} behind for each {{{x}}}. */
export function renderFirst(text, values) {
  const later = []
  const held = text.replace(/\{\{\{([^{}]*)\}\}\}/g, (_, inner) => `\0${later.push(`{{${inner}}}`) - 1}\0`)
  return render(held, values).replace(/\0(\d+)\0/g, (_, i) => later[i])
}
