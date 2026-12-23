import { describe, expect, it } from 'vitest'
import { checkedSection } from '../../src/shared/section.js'

const check = data => () => checkedSection({ name: 's', data })

describe('checkedSection', () => {
  it('accepts every kind in its documented shape', () => {
    const tree = { name: 'src', description: 'code', children: [{ name: 'a.js', description: '' }] }
    for (const data of [
      { type: 'markdown', content: '' },
      { type: 'text', content: 'x' },
      { type: 'code', content: 'x', lang: 'js' },
      { type: 'tree', root: tree },
      { type: 'table', columns: ['a'], rows: [] },
      { type: 'kv', pairs: [['a', null]] },
      { type: 'list', items: [] },
      { type: 'json', value: null },
      { type: 'problems', items: [{ severity: 'warning', message: 'x' }, { severity: 'error', message: 'x', file: 'a.js', line: 1 }] },
    ]) expect(check(data), data.type).not.toThrow()
  })

  it('names the field that is wrong and the ones that were given', () => {
    expect(check({ type: 'json', data: 1 })).toThrow('"s" of type "json" needs "value" to be given (it has: data)')
    expect(check({ type: 'markdown' })).toThrow('(it has: nothing else)')
    expect(check({ type: 'tree', root: { name: 'a', children: [{}] } })).toThrow('needs "root"')
    expect(check({ type: 'kv', pairs: { a: 1 } })).toThrow('needs "pairs"')
    expect(check({ type: 'list', items: 'a' })).toThrow('needs "items"')
  })

  it('refuses types that only look known', () => {
    expect(check({ type: 'constructor' })).toThrow('unknown type "constructor"')
    expect(check('text')).toThrow('needs data such as')
  })

  it('refuses a section without a name', () => {
    expect(() => checkedSection({ data: { type: 'text', content: 'x' } })).toThrow('section.create')
  })

  it('turns a number given as text into text, and refuses other values', () => {
    for (const type of ['markdown', 'text', 'code']) {
      expect(checkedSection({ name: 's', data: { type, content: 0 } }).data).toEqual({ type, content: '0' })
      for (const content of [undefined, null, true, {}, ['a']]) expect(check({ type, content })).toThrow('needs "content" to be a string')
    }
  })
})
