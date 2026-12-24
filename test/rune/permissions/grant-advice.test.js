import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import { CAPABILITIES, grantWarnings } from '../../../src/rune/permissions/grant-advice.js'

describe('grantWarnings', () => {
  it.each([
    '*', '*:*', 'fs.read:**', 'fs.read:/**', 'fs.read:C:/**', 'fs.read:~/**', 'fs.write:**/*', 'fs.write:./**',
    'shell.run:*', 'http.fetch:*', 'http.fetch:GET::**', 'http.fetch:*::https://**', 'env.read:*',
  ])('warns that %s allows a great deal', grant => {
    expect(grantWarnings(grant)).toHaveLength(1)
    expect(grantWarnings(grant)[0]).toContain('lets this rune')
  })

  it.each([
    'fs.read:./**', 'fs.read:src/**', 'fs.write:dist/**', 'fs.glob:*', 'shell.run:git log *',
    'http.fetch:GET::https://api.example.com/**', 'env.read:HOME', 'notify.send', 'rune.run:*', 'cache.read:@local-cache',
  ])('says nothing about %s', grant => {
    expect(grantWarnings(grant)).toEqual([])
  })

  it('names the permission a misspelled one was meant to be', () => {
    expect(grantWarnings('fs.raed:src/**')[0]).toContain('Did you mean "fs.read"?')
    expect(grantWarnings('something')[0]).toContain('Known: ')
  })

  it('points out a missing value', () => {
    expect(grantWarnings('fs.read')[0]).toContain('needs a value')
  })

  it('warns about a misspelled deny rule, not about a wide one', () => {
    expect(grantWarnings('shell.rnu:*', 'deny')).toHaveLength(1)
    expect(grantWarnings('shell.run:*', 'deny')).toEqual([])
  })

  it('knows every permission the checker does', () => {
    const source = readFileSync('src/rune/permissions/permissions.js', 'utf8')
    const checked = [...source.matchAll(/^ {6}case '([a-z.]+)':/gm)].map(m => m[1])
    expect(checked.length).toBeGreaterThan(20)
    expect([...CAPABILITIES].sort()).toEqual([...new Set(checked)].sort())
  })

  it('knows the permissions of the installed libraries', () => {
    expect(grantWarnings('notes.open:a', 'allow', ['notes'])).toEqual([])
    expect(grantWarnings('notes.open', 'allow', ['notes'])[0]).toContain('needs a value')
    expect(grantWarnings('nots.open:a', 'allow', ['notes'])[0]).toContain('has no effect')
  })
})
