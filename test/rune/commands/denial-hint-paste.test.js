import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

// The hint is only worth printing if pasting it works, so these tests paste it: a project with a rune of its
// own, one from a plugin and an alias to that, each reading a file it was not granted.
const root = realpathSync(mkdtempSync(join(tmpdir(), 'crunes-denial-hint-')))
const store = join(root, 'store')
const pluginDir = join(root, 'plugin')
const project = join(root, 'project')
const configFile = join(project, '.crunes', 'config.json')
const write = (file, body) => { mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, body) }
const reader = `import { fs } from '@utils'\nexport async function run(a) { return await fs.read((a._ ?? a)[0] ?? 'other.txt') }\n`

let runRune, grantTarget, permissionHint, loadConfig

beforeAll(async () => {
  write(join(pluginDir, '.crunes-plugin', 'plugin.json'), JSON.stringify({
    format: '1',
    name: 'tools',
    runes: { show: { run: { command: 'show.rune.js', permissions: { allow: ['fs.read:shipped.txt'] } } } },
  }))
  write(join(pluginDir, 'show.rune.js'), reader)
  write(join(store, 'plugins.json'), JSON.stringify({
    format: '1',
    plugins: { 'mkt@tools': { version: '1.0.0', path: pluginDir, cacheDir: pluginDir, local: true, consentedPermissions: {} } },
  }))
  write(join(project, '.crunes', 'own.rune.js'), reader)
  write(join(project, 'other.txt'), 'other content')
  ;({ runRune, grantTarget } = await import('../../../src/rune/resolver.js'))
  ;({ permissionHint } = await import('../../../src/rune/commands/denial-hint.js'))
  ;({ loadConfig } = await import('../../../src/core/config.js'))
})

beforeEach(() => {
  process.env.CRUNES_STORE = store
  write(configFile, JSON.stringify({
    format: '1',
    plugins: { 'mkt@tools': true },
    runes: { own: { run: { command: '.crunes/own.rune.js' } }, short: { plugin: 'mkt@tools:show' } },
  }))
})

afterAll(() => rmSync(root, { recursive: true, force: true }))

async function denialOf(key) {
  const config = loadConfig(project)
  const err = await runRune(project, config, key, []).then(() => null, e => e)
  expect(err?.message).toMatch(/is not permitted/)
  return permissionHint(err.message, { ...(await grantTarget(config, key)), configLayers: 'x' })
}

/** Merges the printed line into the config the way a reader would: into the entry of that name. */
function paste(hint) {
  const line = hint.split('\n').find(l => l.trim().startsWith('"runes"'))
  const config = JSON.parse(readFileSync(configFile, 'utf8'))
  for (const [key, entry] of Object.entries(JSON.parse(`{${line}}`).runes)) {
    const old = config.runes[key] ?? {}
    config.runes[key] = { ...old, run: { ...old.run, ...entry.run } }
  }
  writeFileSync(configFile, JSON.stringify(config))
}

describe('the grant a denial prints, pasted into the config', () => {
  for (const key of ['own', 'project:own', 'show', 'tools:show', 'mkt@tools:show', 'short']) {
    it(`lets ${key} run`, async () => {
      paste(await denialOf(key))
      const [section] = await runRune(project, loadConfig(project), key, [])
      expect(JSON.stringify(section)).toContain('other content')
    })
  }

  it('warns for a plugin rune until the project has a list of its own', async () => {
    const manifest = join(pluginDir, '.crunes-plugin', 'plugin.json')
    expect(await denialOf('show')).toContain(manifest)
    expect(await denialOf('own')).not.toContain('plugin.json')

    const config = JSON.parse(readFileSync(configFile, 'utf8'))
    config.runes['mkt@tools:show'] = { run: { permissions: { allow: ['fs.read:mine.txt'] } } }
    writeFileSync(configFile, JSON.stringify(config))
    expect(await denialOf('show')).not.toContain(manifest)
  })
})
