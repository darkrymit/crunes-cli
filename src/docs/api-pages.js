import { formatNode, signature } from './ts-formatter.js'
import { firstSentence } from './markdown.js'

const PERMISSION = /`([a-z][\w-]*(?:\.[\w-]+)+(?::[^`]*)?)`/g

/**
 * The permissions a description names in their general form, such as `fs.read:<path>`. One with a
 * real value is an example. `known` says whether a name without a value is a permission at all.
 */
export function permissionsIn(description, known = () => false) {
  const found = [...(description ?? '').matchAll(PERMISSION)].map(m => m[1]).filter(permission => {
    const colon = permission.indexOf(':')
    return colon === -1 ? known(permission) : /<[^>]+>/.test(permission) || (colon === permission.length - 1 && known(permission.slice(0, -1)))
  })
  return [...new Set(found)]
}

/** Members with their permissions as data, and those of inner namespaces beside them as `job.list`. */
export function flatten(members, known, prefix = '') {
  return members.flatMap(member => {
    if (member.kind === 'namespace') return flatten(member.members, known, `${prefix}${member.name}.`)
    const named = { ...member, name: prefix + member.name }
    if (member.kind === 'function') return [{ ...named, permissions: permissionsIn(member.description, known) }]
    if (member.methods) return [{ ...named, methods: member.methods.map(m => ({ ...m, permissions: permissionsIn(m.description, known) })) }]
    return [named]
  })
}

const block = text => `\`\`\`ts\n${text}\n\`\`\``
const item = (indent, { name, optional, description }) => `${indent}- \`${name}${optional ? '?' : ''}\`${description ? `: ${description.replaceAll('\n', `\n${indent}  `)}` : ''}`

function parameters(params) {
  return params.flatMap(param => {
    const fields = (param.fields ?? []).filter(f => f.description)
    return param.description || fields.length ? [item('', param), ...fields.map(f => item('  ', f))] : []
  }).join('\n')
}

function functionText(prefix, { name, params = [], returns, returnsDescription, description }) {
  return [block(signature(prefix + name, params, returns)), description, parameters(params), returnsDescription && `Returns: ${returnsDescription}`]
}

/** What a page says about one member; a function with several forms has them all here. */
export function memberText(members, prefix) {
  return members.flatMap(member => member.kind === 'function'
    ? functionText(prefix, member)
    : [block(formatNode({ ...member, description: undefined })), member.description]).filter(Boolean).join('\n\n')
}

const RANK = { variable: 0, function: 1 }
const rank = ({ kind, name }) => (RANK[kind] ?? 2) + (kind === 'function' && name.includes('.') ? 0.5 : 0)

/** The sections of a page about `members`: values, functions, then types, each group as declared. */
export function sectionsFor(members, prefix, words = {}) {
  const byName = Map.groupBy([...members].sort((a, b) => rank(a) - rank(b)), m => m.name)
  return [...byName].map(([name, forms]) => ({ name, also: words[name], text: memberText(forms, prefix) }))
}

/** An entry of an index in data form. */
export const brief = (reference, { kind, name, description }) => ({ reference, kind, name, description: firstSentence(description) })
