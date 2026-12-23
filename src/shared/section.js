const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const isText = v => typeof v === 'string'
const isPrintable = v => isText(v) || typeof v === 'number'
const isRows = v => Array.isArray(v) && v.every(Array.isArray)
const isTreeNode = v => isObject(v) && isText(v.name) && (v.children == null || (Array.isArray(v.children) && v.children.every(isTreeNode)))

/** What each section kind must carry to be displayed: [field, what it must be, check]. */
const REQUIRED = {
  markdown: [['content', 'a string', isPrintable]],
  text: [['content', 'a string', isPrintable]],
  code: [['content', 'a string', isPrintable]],
  tree: [['root', 'an object with a "name", and "children" of the same shape', isTreeNode]],
  table: [['columns', 'an array', Array.isArray], ['rows', 'an array of arrays', isRows]],
  kv: [['pairs', 'an array of [key, value] arrays', isRows]],
  list: [['items', 'an array', Array.isArray]],
  json: [['value', 'given', v => v !== undefined]],
}

const DOCS_HINT = 'See: crunes docs utils section'

function assertSectionData(name, data) {
  const at = `Section "${name}"`
  if (!isObject(data)) throw new Error(`${at} needs data such as { type: 'markdown', content: '…' }. ${DOCS_HINT}`)
  if (!Object.hasOwn(REQUIRED, data.type)) {
    throw new Error(`${at} has unknown type ${JSON.stringify(data.type)}. Expected: ${Object.keys(REQUIRED).join(', ')}. ${DOCS_HINT}`)
  }
  for (const [field, expected, ok] of REQUIRED[data.type]) {
    if (ok(data[field])) continue
    const given = Object.keys(data).filter(k => k !== 'type' && data[k] !== undefined).join(', ') || 'nothing else'
    throw new Error(`${at} of type "${data.type}" needs "${field}" to be ${expected} (it has: ${given}). ${DOCS_HINT}`)
  }
}

/**
 * The section as crunes passes it on; throws unless it can be displayed. Checked where a rune hands
 * a section over, so a wrong shape fails the same way in every output format instead of printing
 * nothing. A number given as text content becomes text, so programs always read a string.
 */
export function checkedSection(section) {
  if (!isObject(section) || !isText(section.name) || !section.name) {
    throw new Error(`A rune must return text or sections made with section.create(name, data). ${DOCS_HINT}`)
  }
  assertSectionData(section.name, section.data)
  if (typeof section.data.content !== 'number') return section
  return { ...section, data: { ...section.data, content: String(section.data.content) } }
}
