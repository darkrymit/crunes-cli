import { describe, expect, it } from 'vitest'
import { buildKnowledge } from '../../src/docs/build-knowledge.js'
import { sectionsOf, splitFrontMatter } from '../../src/docs/markdown.js'
import { validateConfig } from '../../src/core/config.js'
import { CAPABILITIES } from '../../src/rune/permissions/grant-advice.js'

const { files, api, everyGlobal, lifecycle } = buildKnowledge({ capabilities: CAPABILITIES })
const names = file => sectionsOf(splitFrontMatter(files[file]).body).map(s => s.name)
const functions = [...api.utils, ...api.globals].flatMap(g => g.members.map(m => ({ group: g.name, ...m }))).filter(m => m.kind === 'function')

describe('the knowledge base that ships with crunes', () => {
  it('has a section for each member of the API', () => {
    for (const { name, members } of api.utils) expect(names(`utils/${name}.md`)).toEqual(expect.arrayContaining(members.map(m => m.name)))
    for (const { name, members } of api.globals) expect(names(`globals/${name}.md`)).toEqual(expect.arrayContaining(members.map(m => m.name)))
  })

  it('leaves out no global and no export, which groups.json sorts into pages', () => {
    expect(api.globals.flatMap(g => g.members.map(m => m.name)).sort()).toEqual(everyGlobal.map(m => m.name).sort())
    const shown = Object.keys(files).filter(f => /^exports\/(?!index)/.test(f)).flatMap(names)
    expect(shown).toEqual(expect.arrayContaining(lifecycle.map(m => m.name)))
  })

  it('says what each function and page is for, in one line', () => {
    for (const { group, name, description } of functions) expect(description, `${group}.${name}`).toMatch(/\S/)
    for (const [file, text] of Object.entries(files)) {
      if (/(^|\/)index\.md$/.test(file)) continue
      const description = JSON.parse(/^description: (.*)$/m.exec(text)?.[1] ?? '""')
      expect(description, file).toMatch(/\S/)
      expect(description.length, file).toBeLessThanOrEqual(160)
    }
  })

  it('gives the permission of a function as data, wherever its text asks for one', () => {
    const asks = functions.filter(f => /Requires `|needs a `/.test(f.description))
    expect(asks.length).toBeGreaterThan(50)
    for (const { group, name, permissions } of asks) expect(permissions, `${group}.${name}`).not.toEqual([])
    const of = (group, name) => functions.find(f => f.group === group && f.name === name).permissions
    expect(of('fs', 'copy')).toEqual(['fs.read:<src>', 'fs.write:<dest>'])
    expect(of('fs', 'glob')).toEqual(['fs.glob:<cwd>::<pattern>', 'fs.glob:<pattern>'])
    expect(of('notify', 'send')).toEqual(['notify.send'])
    expect(of('fs', 'cwd')).toEqual([])
  })

  it('has samples that can be copied', () => {
    const groups = api.utils.map(g => g.name)
    for (const [file, page] of Object.entries(files)) {
      for (const [, language, code] of page.matchAll(/^```(\w+)\n([\s\S]*?)^```$/gm)) {
        for (const [, names] of code.matchAll(/import \{([^}]+)\} from '@utils'/g)) for (const name of names.split(',')) expect(groups, `${file} imports ${name}`).toContain(name.trim())
        if (language !== 'json' || !/"(runes|plugins)": \{/.test(code) || /"kind"/.test(code)) continue
        for (const config of code.split(/^\/\/.*$/m).filter(c => c.trim())) expect(() => validateConfig(JSON.parse(config), file), config).not.toThrow()
      }
    }
  })

  it('lists every page in the index of its folder, and links to nothing that is not there', () => {
    for (const [file, text] of Object.entries(files)) {
      for (const [, target] of text.replace(/```[\s\S]*?```/g, '').matchAll(/\]\(\/([^)#]+)/g)) expect(Object.keys(files), `${file} links to ${target}`).toContain(target)
      if (file.includes('/') && !file.endsWith('index.md')) expect(files[`${file.split('/')[0]}/index.md`]).toContain(`(/${file})`)
    }
  })
})
