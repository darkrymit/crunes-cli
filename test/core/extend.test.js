import { describe, it, expect } from 'vitest'
import { fold, overlay, settle, unmatchedRemovals, assertOperators } from '../../src/core/extend.js'

describe('overlay — one layer on top of a known value', () => {
  it('replaces with a plain key, adds with +, removes with -', () => {
    expect(overlay({ roots: ['docs/knowledge-bases'] }, { roots: ['my/docs'] })).toEqual({ roots: ['my/docs'] })
    expect(overlay({ enable: ['logs'] }, { 'enable+': ['server.start'] })).toEqual({ enable: ['logs', 'server.start'] })
    expect(overlay({ enable: ['logs', 'db.sql'] }, { 'enable-': ['db.sql'] })).toEqual({ enable: ['logs'] })
  })

  it('removes before it adds, and never repeats an entry', () => {
    expect(overlay({ l: ['a', 'b'] }, { 'l-': ['/./'], 'l+': ['b', 'c', 'c'] })).toEqual({ l: ['b', 'c'] })
    expect(overlay({ l: ['a'] }, { 'l+': ['a'] })).toEqual({ l: ['a'] })
  })

  it('reads /…/ and /…/i as a regex and anything else as an exact entry', () => {
    const rules = ['fs.read:~/.gemini/**', 'fs.read:~/.claude/**', 'shell.run:node *']
    expect(overlay({ allow: rules }, { 'allow-': ['/gemini/'] }).allow).toEqual(rules.slice(1))
    expect(overlay({ allow: rules }, { 'allow-': ['/GEMINI/i'] }).allow).toEqual(rules.slice(1))
    expect(overlay({ allow: rules }, { 'allow-': ['shell.run:*'] }).allow).toEqual(rules)
  })

  it('merges and removes the fields of an object', () => {
    expect(overlay({ o: { a: 1, b: 2 } }, { 'o+': { b: 3, c: 4 }, 'o-': ['a'] })).toEqual({ o: { b: 3, c: 4 } })
  })

  it('treats + with nothing below as the value, and - with nothing below as nothing', () => {
    expect(overlay({}, { 'l+': ['a'], 'm-': ['b'] })).toEqual({ l: ['a'] })
  })

  it('names the key when the two values cannot be combined', () => {
    expect(() => overlay({ port: 1 }, { 'port+': ['a'] }, 'runes["m"].vars')).toThrow('runes["m"].vars["port+"]')
    expect(() => overlay({ l: ['a'] }, { 'l+': { a: 1 } })).toThrow('l+')
  })
})

describe('fold — layers combined before the value beneath them is known', () => {
  it('gives the same result as applying each layer in turn', () => {
    const base = { l: ['a', 'b', 'c'] }
    const one = { 'l+': ['x', 'y'], 'l-': ['a'] }
    const two = { 'l+': ['a', 'z'], 'l-': ['x', '/^b$/'] }
    const inTurn = overlay(overlay(base, one), two)
    expect(inTurn).toEqual({ l: ['c', 'y', 'a', 'z'] })
    expect(overlay(base, fold(one, two))).toEqual(inTurn)
  })

  it('lets a plain key discard pending operations below it', () => {
    expect(fold({ 'l+': ['a'], 'l-': ['b'] }, { l: ['c'] })).toEqual({ l: ['c'] })
  })

  it('does not change its inputs', () => {
    const base = { l: ['a'] }
    fold(base, { 'l+': ['b'] })
    expect(base).toEqual({ l: ['a'] })
  })

  it('settle leaves plain values alone', () => {
    expect(settle({ a: 1, 'l+': ['x'] })).toEqual({ a: 1, l: ['x'] })
  })
})

describe('unmatchedRemovals', () => {
  it('lists the entries that remove nothing', () => {
    expect(unmatchedRemovals(['a', 'b'], ['a', 'gone', '/^b/', '/zz/'])).toEqual(['gone', '/zz/'])
    expect(unmatchedRemovals({ a: 1 }, ['a', 'x'])).toEqual(['x'])
    expect(unmatchedRemovals(undefined, ['a'])).toEqual(['a'])
  })
})

describe('assertOperators', () => {
  it('refuses a plain key beside its + or -, a bad regex, and the wrong shape', () => {
    expect(() => assertOperators({ allow: [], 'allow+': [] }, 'at')).toThrow('at has both "allow" and "allow+"')
    expect(() => assertOperators({ allow: [], 'allow-': [] }, 'at')).toThrow('at has both "allow" and "allow-"')
    expect(() => assertOperators({ 'allow-': ['/(/'] }, 'at')).toThrow('/(/')
    expect(() => assertOperators({ 'allow-': 'a' }, 'at')).toThrow('must be a list')
    expect(() => assertOperators({ 'allow+': 'a' }, 'at')).toThrow('must be a list or an object')
    expect(() => assertOperators({ 'allow+': ['a'], 'allow-': ['/b/'] }, 'at')).not.toThrow()
  })
})
