import { describe, it, expect } from 'vitest'
import { assertPlaceholders, expandRules, expandVars, expandArgv } from '../../src/core/placeholders.js'

const env = { HOME_DIR: 'C:\\Users\\me\\', EMPTY: '', GLOB: '/data/**', PARENS: 'C:/Program Files (x86)' }
const rules = (list, vars = {}, kind = 'allow') => expandRules(list, { vars, kind, where: 'r', env })

describe('expandRules', () => {
  it('fills env and vars, one rule per entry of a list var', () => {
    expect(rules(['fs.read:${vars:roots}/**', 'shell.run:git *'], { roots: ['docs/knowledge-bases', 'b'] }).rules)
      .toEqual(['fs.read:docs/knowledge-bases/**', 'fs.read:b/**', 'shell.run:git *'])
    expect(rules(['${vars:a}-${vars:b}'], { a: ['1', '2'], b: ['x', 'y'] }).rules).toEqual(['1-x', '1-y', '2-x', '2-y'])
    expect(rules(['rune.run:${vars:a.b}'], { 'a.b': 'setup' }).rules).toEqual(['rune.run:setup'])
    expect(rules(['fs.read:${vars:roots}/**'], { roots: [] }).rules).toEqual([])
  })

  it('writes a Windows env path the way rules are written', () => {
    expect(rules(['fs.read:${env:HOME_DIR}/projects/**']).rules).toEqual(['fs.read:C:/Users/me/projects/**'])
  })

  it('uses the default when the env value is missing or empty', () => {
    expect(rules(['fs.read:${env:NOPE:-~/.claude}/**', 'fs.read:${env:EMPTY:-x}/**']).rules)
      .toEqual(['fs.read:~/.claude/**', 'fs.read:x/**'])
  })

  it('skips an allow rule whose env value is missing or empty, and says which', () => {
    expect(rules(['fs.read:${env:NOPE}/**', 'fs.read:${env:EMPTY}/**', 'fs.read:a'])).toEqual({
      rules: ['fs.read:a'],
      skipped: [
        { rule: 'fs.read:${env:NOPE}/**', name: 'NOPE' },
        { rule: 'fs.read:${env:EMPTY}/**', name: 'EMPTY' },
      ],
    })
  })

  it('refuses a deny rule whose env value is missing', () => {
    expect(() => rules(['fs.read:${env:NOPE}/**'], {}, 'deny')).toThrow(/r\.deny.*NOPE is not set/)
  })

  it('refuses an env value that would widen the rule, directly or through a var', () => {
    expect(() => rules(['fs.read:${env:GLOB}'])).toThrow(/GLOB.*pattern characters/)
    expect(() => rules(['fs.read:${env:PARENS}/**'])).toThrow(/pattern characters/)
    const vars = expandVars({ dir: '${env:GLOB}' }, { where: 'r', env })
    expect(() => rules(['fs.read:${vars:dir}'], vars)).toThrow(/pattern characters/)
    expect(rules(['fs.read:${vars:dir}'], { dir: 'a/*' }).rules).toEqual(['fs.read:a/*'])
  })

  it('refuses a var that does not exist or is not text', () => {
    expect(() => rules(['fs.read:${vars:nope}'])).toThrow(/no var "nope"/)
    expect(() => rules(['fs.read:${vars:o}'], { o: { a: 1 } })).toThrow(/"o"/)
  })

  it('writes a doubled dollar sign as a literal placeholder', () => {
    expect(rules(['shell.run:echo $${env:X}']).rules).toEqual(['shell.run:echo ${env:X}'])
  })
})

describe('expandVars and expandArgv', () => {
  it('fills env inside lists and objects and leaves other values alone', () => {
    expect(expandVars({ a: ['${env:HOME_DIR}x'], o: { p: '${env:NOPE:-d}' }, n: 3, s: 'plain' }, { where: 'r', env }))
      .toMatchObject({ a: ['C:\\Users\\me\\x'], o: { p: 'd' }, n: 3, s: 'plain' })
  })

  it('names the var whose env value is missing', () => {
    expect(() => expandVars({ dir: '${env:NOPE}' }, { where: 'runes["r"]', env }))
      .toThrow(/runes\["r"\]\.vars\["dir"\].*NOPE is not set/)
  })

  it('gives one argument per entry of a list var', () => {
    expect(expandArgv(['-f', '${vars:files}', '${env:NOPE:-z}'], { vars: { files: ['a', 'b'] }, where: 'r', env }))
      .toEqual(['-f', 'a', 'b', 'z'])
    expect(() => expandArgv(['${env:NOPE}'], { vars: {}, where: 'r', env })).toThrow(/r\.run\.argv.*NOPE/)
  })
})

describe('assertPlaceholders', () => {
  it('refuses unknown forms with the form to write, and vars inside vars', () => {
    expect(() => assertPlaceholders(['${HOME}'], 'at')).toThrow('${env:HOME}')
    expect(() => assertPlaceholders(['${env:}'], 'at')).toThrow('at')
    expect(() => assertPlaceholders({ a: '${vars:b}' }, 'at', { only: 'env' })).toThrow('${vars:b}')
    expect(() => assertPlaceholders({ a: ['${env:X}', '$${HOME}', 'plain $x'] }, 'at', { only: 'env' })).not.toThrow()
  })
})
