const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/
/** Words a section should also be found by. They are for `docs search`, not for the reader. */
const ALSO = /^<!-- also: (.*?) -->$/

/** An index has one line for each thing. */
const LONGEST = 160

/** The YAML before a page as text, or null, and the page itself. */
export function splitFrontMatter(text) {
  const clean = text.replaceAll('\r\n', '\n')
  const found = FRONT_MATTER.exec(clean)
  return { head: found?.[1] ?? null, body: found ? clean.slice(found[0].length) : clean }
}

/** The first sentence of a text, on one line. Code blocks and headings before it do not count. */
export function firstSentence(text) {
  const prose = (text ?? '').replace(/^(```|~~~)[\s\S]*?^\1$/gm, '').split(/\n\s*\n/).map(p => p.trim()).find(p => p && !/^(#|<!--)/.test(p)) ?? ''
  const line = prose.replace(/^[-*] /, '').replace(/\s+/g, ' ')
  const sentence = /^(.+?[.!?])(?=\s+[A-Z`*(]|$)/.exec(line)?.[1] ?? line
  return sentence.length > LONGEST ? `${sentence.slice(0, sentence.lastIndexOf(' ', LONGEST))} …` : sentence
}

/** `text` split into lines, each with whether it stands inside a code block. */
function withFences(text) {
  let fence = null
  return text.split('\n').map(line => {
    const mark = /^\s*(```|~~~)/.exec(line)?.[1]
    const inside = fence !== null || mark !== undefined
    if (mark && (fence === null || fence === mark)) fence = fence === null ? mark : null
    return { line, inside }
  })
}

/** What a heading is called in a reference: itself when it is one word, such as a function. */
export const sectionName = heading => /^[\w$.-]+$/.test(heading) ? heading : heading.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s+/g, '-')

/** The parts of a page under its `##` headings. */
export function sectionsOf(body) {
  const sections = []
  for (const { line, inside } of withFences(body)) {
    const heading = !inside && /^## +(.+?)\s*$/.exec(line)?.[1]
    if (heading) sections.push({ name: sectionName(heading), heading, lines: [] })
    else sections.at(-1)?.lines.push(line)
  }
  return sections.map(({ name, heading, lines }) => {
    const text = lines.join('\n').trim()
    return { name, heading, also: alsoIn(text), text: shown(text), description: firstSentence(text) }
  })
}

const isAlso = ({ line, inside }) => !inside && ALSO.test(line)
const alsoIn = text => withFences(text).filter(isAlso).map(({ line }) => ALSO.exec(line)[1]).join(' ')

/** A text as a reader gets it. */
export const shown = text => withFences(text)
  .filter((at, i, all) => !isAlso(at) && !(at.line === '' && i > 0 && isAlso(all[i - 1])))
  .map(({ line }) => line).join('\n').trim()

const LINK = /\]\((knowledge-base:|\/)([^)\s#]*?)(?:\.md)?(#[^)\s]*)?\)/g
const CODE = /(`+[^`]*`+)/

/** What the references of a knowledge base begin with, by the name it gives itself in `knowledge-base:` links. */
export const prefixOf = (id, prefixes) => prefixes.get(id) ?? `${id}/`

/** Links to other pages, written as the references that open them. */
export function linksAsReferences(text, prefix, prefixes = new Map()) {
  const reference = (_, kind, to, part = '') => {
    const page = to.replace(/(^|\/)index$/, '$1')
    return `](${kind === '/' ? prefix + page : page.replace(/^([^/]+)\/?/, (_, id) => prefixOf(id, prefixes))}${part})`
  }
  return withFences(text).map(({ line, inside }) => inside ? line : line.split(CODE).map((piece, i) => i % 2 ? piece : piece.replace(LINK, reference)).join('')).join('\n')
}
