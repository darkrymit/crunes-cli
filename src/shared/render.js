import { isPlain, sym, useColor } from './output.js'

/**
 * Renders a single data object to a plain or terminal-formatted string.
 * Throws on unknown section kinds.
 */
export function render(data, opts = {}) {
  if (!data) return null
  const plain = opts.plain ?? isPlain()
  const piped = opts.piped ?? !process.stdout.isTTY
  const width = opts.width ?? process.stdout.columns ?? 80

  switch (data.type) {
    case 'markdown':
    case 'text':
      return data.content ?? null
    case 'tree':
      return renderTree(data.root, plain)
    case 'table':
      return renderTable(data.columns, data.rows, { plain: plain || piped, width })
    case 'kv':
      return renderKv(data.pairs)
    case 'list':
      return renderList(data.items)
    case 'code':
      return data.content ?? ''
    case 'json':
      return data.value === undefined ? '' : JSON.stringify(data.value, null, 2)
    case 'problems':
      return renderProblems(data.items)
    default:
      throw new Error(`Unknown section kind: "${data.type}"`)
  }
}

/**
 * Renders a Section object to CLI text output (content-only).
 * Prints `## {title}` only when `section.title` is set; never prints `name` or `attrs`.
 */
export function renderSection(section, opts = {}) {
  if (!section) return null
  const parts = []
  if (section.title) parts.push(`## ${section.title}`)

  const content = render(section.data, opts)
  if (content) parts.push(content)

  return parts.filter(Boolean).join('\n') || null
}

function treeLine({ name, description }) {
  return description ? `${name.padEnd(12)}${description}` : name
}

function renderTree(root, plain = false) {
  if (!root) return null
  const lines = [treeLine(root)]
  appendChildren(root.children ?? [], '', lines, plain)
  return lines.join('\n')
}

function appendChildren(children, prefix, lines, plain) {
  for (let i = 0; i < children.length; i++) {
    const child = children[i]
    const isLast = i === children.length - 1
    const connector = plain
      ? (isLast ? '`-- ' : '|-- ')
      : (isLast ? '└── ' : '├── ')
    const childPrefix = prefix + (isLast ? '    ' : (plain ? '|   ' : '│   '))
    lines.push(`${prefix}${connector}${treeLine(child)}`)
    appendChildren(child.children ?? [], childPrefix, lines, plain)
  }
}

function truncateCell(str, maxWidth) {
  if (maxWidth <= 0) return ''
  if (str.length <= maxWidth) return str
  if (maxWidth === 1) return '…'
  return str.slice(0, maxWidth - 1) + '…'
}

function renderTable(columns = [], rows = [], { plain = false, width = 80 } = {}) {
  const cols = columns.map(c => String(c ?? ''))
  const strRows = (rows ?? []).map(r => (r ?? []).map(c => String(c ?? '')))
  if (cols.length === 0 && strRows.length === 0) return ''

  if (plain) {
    const lines = []
    if (cols.length > 0) lines.push(cols.join('\t'))
    for (const r of strRows) lines.push(r.join('\t'))
    return lines.join('\n')
  }

  const colCount = Math.max(cols.length, ...strRows.map(r => r.length), 0)
  if (colCount === 0) return ''

  const widths = Array.from({ length: colCount }, (_, idx) => {
    const headerLen = cols[idx]?.length ?? 0
    const cellMax = strRows.reduce((max, r) => Math.max(max, r[idx]?.length ?? 0), 0)
    return Math.max(headerLen, cellMax, 1)
  })

  const gap = 2
  const totalGap = gap * Math.max(colCount - 1, 0)
  const budget = Math.max(width - totalGap, colCount * 3)
  let totalWidth = widths.reduce((a, b) => a + b, 0)

  // Shrink widest columns first so the table fits within terminal width.
  while (totalWidth > budget) {
    let maxIdx = 0
    for (let i = 1; i < widths.length; i++) {
      if (widths[i] > widths[maxIdx]) maxIdx = i
    }
    if (widths[maxIdx] <= 3) break
    widths[maxIdx]--
    totalWidth--
  }

  const formatRow = (cells) =>
    widths.map((w, idx) => truncateCell(cells[idx] ?? '', w).padEnd(w)).join(' '.repeat(gap)).trimEnd()

  const lines = []
  if (cols.length > 0) {
    lines.push(formatRow(cols))
    lines.push(widths.map(w => '─'.repeat(w)).join(' '.repeat(gap)))
  }
  for (const r of strRows) lines.push(formatRow(r))
  return lines.join('\n')
}

function renderKv(pairs = []) {
  if (!pairs || pairs.length === 0) return ''
  const strPairs = pairs.map(([k, v]) => [String(k ?? ''), String(v ?? '')])
  const maxKey = Math.max(...strPairs.map(([k]) => k.length))
  return strPairs.map(([k, v]) => `${k.padEnd(maxKey)}  ${v}`).join('\n')
}

function renderProblems(items) {
  if (items.length === 0) return `${sym.ok()} No problems`
  const places = items.map(({ file, line }) => (file ? `${file}${line ? `:${line}` : ''}` : ''))
  const width = Math.max(...places.map(p => p.length))
  const lines = items.map(({ severity, message }, i) => {
    const mark = severity === 'error' ? sym.err() : sym.warn()
    // Only the words --plain uses as marks differ in length.
    return `${isPlain() ? mark.padEnd(6) : mark} ${width ? `${places[i].padEnd(width)}  ` : ''}${message.replaceAll('\n', '\n    ')}`
  })
  const count = (severity, n = items.filter(p => p.severity === severity).length) => (n ? [`${n} ${severity}${n === 1 ? '' : 's'}`] : [])
  return [...lines, [...count('error'), ...count('warning')].join(', ')].join('\n')
}

function renderList(items = []) {
  if (!items || items.length === 0) return ''
  return items.map(item => `- ${String(item ?? '')}`).join('\n')
}

export { useColor }
