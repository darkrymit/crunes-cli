import { permissionsIn } from './api-pages.js'

// Reads the type file of a library without the TypeScript compiler, which users do not have. It
// finds out what is declared, with its comment and signature; the types themselves stay text. What it
// does not understand makes it give up on the whole file, which is then shown as it is.

const OPENING = '([{'
const CLOSING = ')]}'
const HEAD = /^(?:(?:export|declare|default|public|protected|private|static|readonly|abstract|async|get|set)\s+)*(?:(const|let|var|function|class|interface|type|namespace|module|enum)\s+)?([A-Za-z_$][\w$]*)?(\?)?/
const MODIFIERS = /^(?:(?:export|declare|default)\s+)+/
/** At the end or start of a line, these say that a declaration goes on. */
const GOES_ON_AFTER = /[|&,:=<(.?]$|=>$|\bextends$|\bimplements$/
const GOES_ON_WITH = /^\s*([|&,:=.?>]|=>|extends\b|implements\b)/

const cleanComment = text => text.replace(/^\/\*\*|\*\/$/g, '').split('\n').map(line => line.replace(/^\s*\* ?/, '')).join('\n').trim()

/** Skip a string, a template or a comment that starts at `i`. */
function skip(src, i) {
  if (src.startsWith('//', i)) { const end = src.indexOf('\n', i); return end === -1 ? src.length : end }
  if (src.startsWith('/*', i)) { const end = src.indexOf('*/', i); return end === -1 ? src.length : end + 2 }
  if (!'\'"`'.includes(src[i])) return i
  let end = i + 1
  while (end < src.length && src[end] !== src[i]) end += src[end] === '\\' ? 2 : 1
  return end + 1
}

/** Split a block into its declarations: the text of each, and the comment above it. */
function statements(src) {
  const found = []
  let comment = ''
  let start = -1
  let depth = 0
  let code = ''
  const finish = end => {
    if (start !== -1 && code.trim()) found.push({ comment, text: src.slice(start, end).trim(), code: code.trim() })
    if (start !== -1) comment = ''
    start = -1
    code = ''
  }
  for (let i = 0; i < src.length;) {
    if (start === -1 && src.startsWith('/**', i)) { const end = skip(src, i); comment = cleanComment(src.slice(i, end)); i = end; continue }
    const after = skip(src, i)
    if (after !== i) {
      if (start !== -1 && !src.startsWith('/', i)) code += src.slice(i, after)
      i = after
      continue
    }
    const char = src[i]
    if (start === -1 && !/[\s;,]/.test(char)) start = i
    if (start !== -1) {
      if (OPENING.includes(char)) depth++
      if (CLOSING.includes(char)) depth--
      if (depth < 0) throw new Error('a bracket is closed that was not opened')
      if (depth === 0 && char === ';') { finish(i); i++; continue }
      if (depth === 0 && char === '\n' && !GOES_ON_AFTER.test(code.trimEnd()) && !GOES_ON_WITH.test(src.slice(i))) { finish(i); i++; continue }
      code += char
    }
    i++
  }
  if (depth !== 0) throw new Error('a bracket is not closed')
  finish(src.length)
  return found
}

const oneLine = text => text.replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')').trim()

/** What stands in the outermost braces of a declaration, or null. */
function bodyOf(text) {
  let depth = 0
  for (let i = 0; i < text.length;) {
    const after = skip(text, i)
    if (after !== i) { i = after; continue }
    if (text[i] === '{' && depth === 0) return text.slice(i + 1, text.lastIndexOf('}'))
    if ('(['.includes(text[i])) depth++
    if (')]'.includes(text[i])) depth--
    i++
  }
  return null
}

const describe = (name, kind, { comment, code }) => {
  const permissions = permissionsIn(comment)
  return { name, kind, description: comment, signature: oneLine(code.replace(MODIFIERS, '')), ...(permissions.length && { permissions }) }
}

/**
 * `{ description, objects, members }` of a type file, or null when it holds anything this does not
 * understand. Members of the exported object are named as they are, and with the object when there
 * are several; those of a type are named with the type, as in `Reader.query`.
 */
export function readTypes(source) {
  try {
    const src = source.replaceAll('\r\n', '\n')
    const members = []
    let description = ''
    const all = statements(src)
    const isObject = ({ code }) => /^(?:(?:export|declare)\s+)*(?:const|let|var)\s+[\w$]+\s*:\s*\{/.test(code)
    const objects = all.filter(isObject).map(({ code }) => HEAD.exec(code)[2])
    const inner = (statement, prefix, object = null) => {
      const lines = []
      for (const member of statements(bodyOf(statement.text))) {
        const [, , name] = HEAD.exec(member.code)
        if (/^(?:static\s+)?(?:private|protected)\b|^#/.test(member.code)) continue
        lines.push(oneLine(member.code))
        if (!name && object) throw new Error('a member of an object without a plain name')
        if (!name) continue // [key: string]: … or a call signature: shown with the whole only
        const rest = member.code.slice(HEAD.exec(member.code)[0].length).trimStart()
        const shownAs = object ? { ...member, code: member.code.replace(name, () => `${object}.${name}`) } : member
        members.push(describe(prefix + name, /^[(<]/.test(rest) || /^:\s*(<[^>]*>)?\(.*=>/s.test(rest) ? 'function' : 'property', shownAs))
      }
      return lines
    }
    for (const statement of all) {
      const [, keyword, name] = HEAD.exec(statement.code)
      const kind = { let: 'const', var: 'const', module: 'namespace' }[keyword] ?? keyword
      if (!keyword || !name) {
        if (/^export default [\w$]+$/.test(statement.code) || /^import type\b/.test(statement.code)) continue
        return null // export … from, export =, declare global …
      }
      if (isObject(statement)) {
        description ||= statement.comment
        if (statement.comment !== description) members.push(describe(name, kind, { ...statement, code: name }))
        inner(statement, objects.length > 1 ? `${name}.` : '', name)
        continue
      }
      if (['interface', 'class', 'namespace'].includes(kind)) {
        const at = members.length
        const lines = inner(statement, `${name}.`)
        const title = oneLine(statement.code.slice(0, statement.code.indexOf('{')).replace(MODIFIERS, ''))
        members.splice(at, 0, { ...describe(name, kind, statement), signature: `${title} {\n${lines.map(l => `  ${l}`).join('\n')}\n}` })
        continue
      }
      members.push(describe(name, kind, statement))
    }
    return members.length ? { description, objects, members } : null
  } catch {
    return null
  }
}
