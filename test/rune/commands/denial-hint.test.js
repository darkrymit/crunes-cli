import { describe, it, expect } from 'vitest'
import { denialFields, permissionHint } from '../../../src/rune/commands/denial-hint.js'

const CTX = { key: 'inventory', configLayers: 'project config (/p/.crunes)' }

describe('permissionHint', () => {
  it('returns null for a message that is not a denial', () => {
    expect(permissionHint('TypeError: md.list is not a function', CTX)).toBeNull()
  })

  it('names the permissions allow command for the denied grant', () => {
    const out = permissionHint("'fs.read:package.json' is not permitted.", CTX)
    expect(out).toContain("crunes permissions allow inventory 'fs.read:package.json'")
    expect(out).toContain('project config (/p/.crunes)')
  })

  it('offers a blocked file or everything in its folder', () => {
    const out = permissionHint("'fs.read:src/api/users.js' is not permitted.", CTX)
    expect(out).toContain("crunes permissions allow inventory 'fs.read:src/api/users.js'")
    expect(out).toContain("crunes permissions allow inventory 'fs.read:src/api/**'")
  })

  it('does not offer a folder that is the whole project, a disk, or above the project', () => {
    for (const file of ['package.json', './package.json', '../notes.txt', '~/notes.txt', 'C:/notes.txt', '/notes.txt', '@plugin/data.json']) {
      expect(permissionHint(`'fs.read:${file}' is not permitted.`, CTX)).not.toContain('/**')
    }
  })

  it('passes --repl when lifecycle is repl', () => {
    const out = permissionHint("'fs.read:x' is not permitted.", { ...CTX, lifecycle: 'repl' })
    expect(out).toContain("crunes permissions allow inventory 'fs.read:x' --repl")
    expect(out).toContain('neither inherits from the other')
  })

  it('points shell denials at shell explain', () => {
    const out = permissionHint("'shell.run:git log' is not permitted.", CTX)
    expect(out).toContain('crunes shell explain')
  })

  it('warns that fs.glob grants are matched exactly', () => {
    const out = permissionHint("'fs.glob:./**/*.js' is not permitted.", CTX)
    expect(out).toContain('match the pattern string exactly')
    expect(out).toContain("crunes permissions allow inventory 'fs.glob:./**/*.js'")
  })

  it('does not offer a grant for an unscannable command', () => {
    const out = permissionHint("Cannot scan command: 'eval' at offset 0 is not supported.", CTX)
    expect(out).toContain('No grant overrides this')
    expect(out).not.toContain('"allow"')
  })

  it('keeps a value containing a colon intact', () => {
    const out = permissionHint("'http.fetch:GET::**/q/health' is not permitted.", CTX)
    expect(out).toContain("crunes permissions allow inventory 'http.fetch:GET::**/q/health'")
  })
})

describe('denialFields', () => {
  it('gives the narrowest grant as one command, quoted for a shell', () => {
    expect(denialFields("'fs.read:src/a.js' is not permitted.", CTX))
      .toEqual({ code: 'PERMISSION_DENIED', hint: "crunes permissions allow inventory 'fs.read:src/a.js'" })
    expect(denialFields("'shell.run:echo 'hi'' is not permitted.", CTX).hint)
      .toBe(`crunes permissions allow inventory 'shell.run:echo '\\''hi'\\'''`)
  })

  it('offers no command when no grant could help, and nothing for other errors', () => {
    expect(denialFields("Cannot scan command: 'eval' at offset 0 is not supported.", CTX)).toEqual({ code: 'PERMISSION_DENIED' })
    expect(denialFields('no luck', CTX)).toBeNull()
  })
})
