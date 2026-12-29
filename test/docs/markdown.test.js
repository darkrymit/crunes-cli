import { describe, expect, it } from 'vitest'
import { firstSentence, linksAsReferences, sectionsOf, shown, splitFrontMatter } from '../../src/docs/markdown.js'

describe('a page', () => {
  it('has a section for each heading that does not stand in a code block', () => {
    const page = '# T\n\nIntro.\n\n## Set, look up, undo\n\n<!-- also: change -->\n\nOne. Two.\n\n```bash\n## not a heading\n```\n\n### Inner\n\nx\n\n## stat\n\ny'
    expect(sectionsOf(page).map(({ name, heading, also, description }) => [name, heading, also, description])).toEqual([
      ['set-look-up-undo', 'Set, look up, undo', 'change', 'One.'], ['stat', 'stat', '', 'y'],
    ])
    expect(sectionsOf(page)[0].text).toBe('One. Two.\n\n```bash\n## not a heading\n```\n\n### Inner\n\nx')
  })

  it('shows its links as references, but not the samples of links in it', () => {
    const page = 'See [a](/recipes/a.md#part), [b](knowledge-base:core/b), [c](knowledge-base:crunes/utils/fs.md), [all](/index.md), [web](https://x.y/z.md).\n`[a](/recipes/a.md)`\n```md\n[a](/recipes/a.md)\n```'
    expect(linksAsReferences(page, 'kit/', new Map([['crunes', '']]))).toBe('See [a](kit/recipes/a#part), [b](core/b), [c](utils/fs), [all](kit/), [web](https://x.y/z.md).\n`[a](/recipes/a.md)`\n```md\n[a](/recipes/a.md)\n```')
  })

  it('hides words for the search, but not a sample of them', () => {
    expect(shown('<!-- also: x y -->\n\nText\n\n```md\n<!-- also: x -->\n```')).toBe('Text\n\n```md\n<!-- also: x -->\n```')
  })

  it('is described by its first sentence, on one line of a sensible length', () => {
    expect(firstSentence('```ts\ncode\n```\n\nReads a file,\ne.g. one. Then more.')).toBe('Reads a file, e.g. one.')
    expect(firstSentence('- **a** — first')).toBe('**a** — first')
    expect(firstSentence('word '.repeat(60)).length).toBeLessThanOrEqual(162)
    expect(firstSentence('')).toBe('')
  })

  it('reads with Windows line endings', () => {
    expect(splitFrontMatter('---\r\ntitle: T\r\n---\r\n# T\r\n')).toEqual({ head: 'title: T', body: '# T\n' })
  })
})
