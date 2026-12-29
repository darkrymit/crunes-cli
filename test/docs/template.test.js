import { describe, expect, it } from 'vitest'
import { namesIn, open, render, renderFirst } from '../../src/docs/template.js'

describe('render', () => {
  it('fills in names, lists and nested values, and escapes nothing', () => {
    expect(render('{{a.b}} {{#list}}[{{name}} of {{top}}]{{/list}}', { a: { b: '<x> & "y"' }, top: 1, list: [{ name: 'n' }, { name: 'm' }] })).toBe('<x> & "y" [n of 1][m of 1]')
    expect(render('{{#list}}`{{.}}` {{/list}}{{^none}}nothing{{/none}}', { list: ['a', 'b'], none: [] })).toBe('`a` `b` nothing')
    expect(render('{{n}} {{no}}', { n: 0, no: false })).toBe('0 false')
  })

  it.each([
    ['{{nope}}', {}], ['{{a.nope}}', { a: {} }], ['{{#list}}{{nope}}{{/list}}', { list: [{ x: 1 }] }],
    ['{{#nope}}x{{/nope}}', {}], ['{{^a.nope}}x{{/a.nope}}', { a: {} }], ['{{gone}}', { gone: null }],
  ])('refuses %s, for which there is no value', (text, values) => {
    expect(() => render(text, values)).toThrow(/^no value for \{\{(a\.)?(nope|gone)\}\}$/)
  })

  it('leaves out a section about something this project does not have', () => {
    const values = { commands: open({ list: { usage: 'knowledge-base list' } }) }
    expect(render('{{#commands.list}}{{usage}}{{/commands.list}}{{#commands.broken}}broken{{/commands.broken}}', values)).toBe('knowledge-base list')
    expect(render('{{^commands.broken}}none{{/commands.broken}}', values)).toBe('none')
    expect(() => render('{{commands.broken}}', values)).toThrow('no value for {{commands.broken}}')
    expect(() => render('{{#commands.list.nope}}x{{/commands.list.nope}}', values)).toThrow('no value')
  })

  it('still knows the outer names inside such a part', () => {
    const values = { version: '1', commands: open({ list: { usage: 'u' } }) }
    expect(render('{{#commands}}{{version}}{{#list}}{{usage}}{{/list}}{{#gone}}x{{/gone}}{{/commands}}', values)).toBe('1u')
  })

  it('finds a name that holds dots', () => {
    expect(render('{{vars.db.host}} {{vars.db.port.min}}', { vars: open({ 'db.host': 'h', 'db.port': { min: 1 } }) })).toBe('h 1')
  })

  it('does not include other pages', () => {
    expect(() => render('{{>other}}', {})).toThrow('cannot include')
  })
})

describe('two steps', () => {
  it('leave the second to the reader', () => {
    const first = renderFirst('{{built}} {{{#runes}}}`{{{key}}}`{{{/runes}}}', { built: 'B' })
    expect(first).toBe('B {{#runes}}`{{key}}`{{/runes}}')
    expect(render(first, { runes: [{ key: 'a' }, { key: 'b' }] })).toBe('B `a``b`')
  })

  it('name what the second needs', () => {
    expect([...namesIn('{{version}} {{#runes}}{{key}}{{/runes}} {{^failed}}{{&a.b}}{{/failed}}')]).toEqual(['version', 'runes', 'key', 'failed', 'a.b'])
    expect([...namesIn('no template')]).toEqual([])
  })
})
