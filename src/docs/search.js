import { readSections } from './catalog.js'
import { firstSentence, sectionsOf } from './markdown.js'
import { output } from '../shared/output.js'

/** `files` and `file`, `caches` and `cache`, `writing` and `write` are the same word. */
function stem(word) {
  const short = word.replace(/(ing|ed|s)$/, '')
  return short.length > 4 ? short.replace(/e$/, '') : short
}

const wordsOf = text => (text.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map(stem)
const LITTLE = new Set(wordsOf('a an the to of in on by for with and or from is it do i how my'))

/** What a word is worth by where it stands. */
const WORTH = { title: 5, words: 4, description: 3, text: 1 }

function score(wanted, { title, words, description, text }) {
  const places = { title: wordsOf(title), words: wordsOf(words), description: wordsOf(description), text: new Set(wordsOf(text)) }
  let sum = 0
  for (const word of wanted) {
    const worth = Object.entries(WORTH).reduce((s, [place, value]) => s + ([...places[place]].includes(word) ? value : 0), 0)
    // Fitting several of the words counts for more than one of them everywhere.
    sum += worth > WORTH.text ? worth + 3 : worth
  }
  // Types, which start with a capital letter, are found through the functions that use them.
  return sum && sum - (/(^|\.)[A-Z]\w*$/.test(title) ? 4 : 0)
}

/** The sections as they are in this project. A page that cannot be filled in does not end the search. */
async function sectionsHere(page) {
  try {
    return await readSections(page)
  } catch (err) {
    output.warn(`"${page.reference}" cannot be filled in for this project: ${err.message}`)
    return []
  }
}

const GENERATED = new Set(['allowed-here'])

/** The pages and sections that fit the words, best first: `{ reference, title, description }`. */
export async function search(question, { pages }, limit = 10) {
  const all = wordsOf(question)
  const wanted = all.filter(w => !LITTLE.has(w)).length ? all.filter(w => !LITTLE.has(w)) : all
  const found = pages.flatMap(page => {
    const name = page.reference.split('/').at(-1)
    const unit = { page, reference: page.reference, title: page.title, words: `${page.words} ${name}`, description: page.description, text: page.raw }
    const api = /^(utils|globals|@lib)\//.test(page.reference)
    const parts = sectionsOf(page.raw).filter(s => !GENERATED.has(s.name)).map(s => ({
      page, reference: `${page.reference}#${s.name}`, title: api ? `${name}.${s.name}` : s.heading, words: s.also, description: s.description, text: s.text,
    }))
    return [{ ...unit, text: api ? firstSentence(page.raw) : page.raw }, ...parts]
  }).map(unit => ({ ...unit, score: score(wanted, unit) })).filter(unit => unit.score > 0).sort((a, b) => b.score - a.score)

  const results = []
  for (const { page, reference, title, description } of found) {
    if (results.length === limit) break
    if (page.template && reference.includes('#')) {
      // A page may leave out what this project does not have.
      const section = (await sectionsHere(page)).find(s => s.reference === reference)
      if (section) results.push({ reference, title, description: section.description })
      continue
    }
    results.push({ reference, title, description })
  }
  return results
}
