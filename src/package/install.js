import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { extract as tarExtract } from 'tar'
import { loadManifest } from './manifest.js'
import { getPackageCacheDir, ensureStoreDirs } from '../store/index.js'
import { registerPackage, loadRegistry, removePackage } from './registry.js'
import { listOf, neededLibraries } from './kinds.js'
import { describeNativeCode, recordTrust, trustOf } from './trust.js'
import { resolveFromMarketplace } from '../marketplace/marketplace.js'
import { installDeps } from './deps.js'
import { promptConsent, diffPermissions, promptReConsent } from './consent.js'
import { getConfigPath, readRawConfig, writeRawConfig, setEnabled as setEnabledIn } from '../core/config-writer.js'
import { switches } from '../core/config.js'
import { scopedPermissions } from '../core/rune-entry.js'
import { CAPABILITIES } from '../rune/permissions/grant-advice.js'

const execFileAsync = promisify(execFile)

function collectAllowFromRune(rune) {
  const all = []
  for (const lifecycle of Object.values(scopedPermissions(rune) ?? {})) {
    for (const perm of lifecycle?.allow ?? []) {
      if (!all.includes(perm)) all.push(perm)
    }
  }
  return all
}

/**
 * Resolve a source string to { type, resolved, subpath? }
 *   type: 'local' | 'github' | 'git' | 'npm'
 */
export function classifySource(source) {
  if (source.startsWith('.') || source.startsWith('/') || source.startsWith('~') || /^[A-Za-z]:[/\\]/.test(source)) {
    return { type: 'local', resolved: source.replace(/^~/, os.homedir()) }
  }
  if (source.startsWith('https://') || source.startsWith('git+')) {
    return { type: 'git', resolved: source }
  }
  const [baseSource, subpath] = source.split('#')
  if (/^[\w-]+\/[\w.-]+$/.test(baseSource) || baseSource.startsWith('github:')) {
    const repo = baseSource.replace(/^github:/, '')
    return { type: 'github', resolved: `https://github.com/${repo}`, ...(subpath && { subpath }) }
  }
  return { type: 'npm', resolved: source }
}

export async function downloadGitHub(repoUrl, destDir) {
  try {
    await downloadGit(`${repoUrl}.git`, destDir)
    return
  } catch {
    // Clean partial clone state before tarball fallback (e.g. git missing or clone failed)
    await fs.rm(destDir, { recursive: true, force: true })
    await fs.mkdir(destDir, { recursive: true })
  }
  const archiveUrl = `${repoUrl}/archive/HEAD.tar.gz`
  const res = await fetch(archiveUrl, { headers: { 'User-Agent': 'crunes-cli' } })
  if (!res.ok) throw new Error(`Failed to download ${repoUrl}: HTTP ${res.status}`)
  const buf = Buffer.from(await res.arrayBuffer())
  const tarPath = path.join(destDir, 'package.tar.gz')
  await fs.writeFile(tarPath, buf)
  await tarExtract({ file: tarPath, cwd: destDir, strip: 1 })
  await fs.rm(tarPath)
}

async function downloadGit(gitUrl, destDir) {
  await execFileAsync('git', ['clone', '--depth=1', gitUrl, destDir])
}

async function downloadNpm(packageName, destDir) {
  const tmp = destDir + '.tmp-npm'
  await fs.mkdir(tmp, { recursive: true })
  try {
    await execFileAsync('npm', ['pack', packageName, '--pack-destination', tmp], { shell: process.platform === 'win32' })
    const files = await fs.readdir(tmp)
    const tarball = files.find(f => f.endsWith('.tgz'))
    if (!tarball) throw new Error(`npm pack produced no tarball for ${packageName}`)
    await fs.mkdir(destDir, { recursive: true })
    await tarExtract({ file: path.join(tmp, tarball), cwd: destDir, strip: 1 })
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
}

/** Every permission each rune of a plugin asks for: what a user agrees to, and an update is compared with. */
const permissionsOf = manifest => Object.fromEntries(
  Object.entries(manifest.runes ?? {}).map(([key, rune]) => [key, collectAllowFromRune(rune)]))

/**
 * Install a package from source into the global store, or update it when it is installed.
 *
 * @param {string} source      - local path, github:owner/repo, git URL, or npm package
 * @param {string} projectDir  - project root (for updating .crunes/config.json)
 * @param {{ kind: string, marketplaceName: string, name: string, version: string, description?: string }} offered
 *   what the marketplace says about it
 * @returns {Promise<{ installed: boolean, name: string, version?: string, needsTrust?: boolean, libraries?: object[] }>}
 */
export async function installPackage(source, projectDir, offered, { yes = false, global = false, enable = true } = {}) {
  const { kind = 'plugin', marketplaceName, name, version, description } = offered
  if (!marketplaceName) throw new Error(`Direct installs are not allowed. Use: crunes ${kind} install <marketplace>@<name>`)
  if (!name || !version) throw new Error(`The marketplace gives no name or version: name="${name}", version="${version}"`)
  if (kind === 'library' && CAPABILITIES.some(capability => capability.startsWith(`${name}.`))) {
    // Its permissions start with its name, and would read like crunes's own.
    throw new Error(`A library cannot be called "${name}": crunes has permissions of that name`)
  }
  const key = `${marketplaceName}@${name}`
  const { type, resolved, subpath } = classifySource(source)

  await ensureStoreDirs()

  const isLocal = type === 'local'
  const tempRoot = isLocal ? null : path.join(os.tmpdir(), `crunes-install-${Date.now()}-${name}`)
  let stagingDir = isLocal ? path.resolve(resolved) : tempRoot
  if (tempRoot) await fs.mkdir(tempRoot, { recursive: true })

  try {
    if (type === 'github') {
      await downloadGitHub(resolved, tempRoot)
      if (subpath) stagingDir = path.join(tempRoot, subpath)
    } else if (type === 'git') await downloadGit(resolved, stagingDir)
    else if (type === 'npm') await downloadNpm(resolved, stagingDir)

    const manifest = await loadManifest(stagingDir, kind)
    const existing = (await loadRegistry())[listOf(kind)][key]

    // Asked before anything is written. Trust is compared with the new code, not with what is installed.
    const trust = trustOf({ path: stagingDir, trusted: existing?.trusted }, manifest)
    const native = trust && trust.state !== 'trusted' ? describeNativeCode(stagingDir, manifest) : ''
    const answer = existing
      ? await promptReConsent(key, diffPermissions(existing.consentedPermissions ?? {}, manifest), { yes, native })
      : await promptConsent(name, manifest, { yes, native })
    if (answer === 'no') return { installed: false, name: key }

    const cacheDir = getPackageCacheDir(listOf(kind), name, version, marketplaceName)
    if (isLocal) await fs.mkdir(cacheDir, { recursive: true })
    else await fs.cp(stagingDir, cacheDir, { recursive: true })
    await installDeps(cacheDir, manifest.dependencies)

    await registerPackage(kind, {
      marketplaceName, name, version, description,
      path: isLocal ? stagingDir : cacheDir, cacheDir, local: isLocal,
      consentedPermissions: permissionsOf(manifest),
    })
    if (native && answer === 'yes') await recordTrust(kind, key, manifest)
    if (enable) await setEnabled(projectDir, kind, key, true, global)

    const libraries = await installMissingLibraries(key, manifest, projectDir, { yes })
    return { installed: true, name: key, version, needsTrust: Boolean(native) && answer !== 'yes', libraries }
  } finally {
    if (tempRoot) await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => {})
  }
}

/** The libraries a package names, those that are not here yet. Its runes may use them without a switch in the config. */
async function installMissingLibraries(key, manifest, projectDir, { yes }) {
  const results = []
  for (const library of neededLibraries(key, manifest)) {
    if ((await loadRegistry()).libraries[library]) continue
    const at = library.indexOf('@')
    try {
      const { resolvedSource, ...offered } = await resolveFromMarketplace(library.slice(0, at), library.slice(at + 1), 'library')
      results.push(await installPackage(resolvedSource, projectDir, offered, { yes, enable: false }))
    } catch (err) {
      results.push({ installed: false, name: library, error: err.message })
    }
  }
  return results
}

async function setEnabled(projectDir, kind, key, enabled, global) {
  if (!projectDir && !global) return
  const configPath = getConfigPath({ configRoot: projectDir, global })
  if (readRawConfig(configPath) === null) {
    if (!global) return // rootless install: registered, enabled nowhere
    await writeRawConfig(configPath, { runes: {} })
  }
  await setEnabledIn(configPath, listOf(kind), key, enabled)
}

/** Uninstall drops the key outright: a `false` would outlive the package. */
async function removeEnabled(projectDir, kind, key, global) {
  if (!projectDir && !global) return
  try {
    const configPath = getConfigPath({ configRoot: projectDir, global })
    const config = readRawConfig(configPath)
    if (!config) return
    const list = switches(config[listOf(kind)])
    if (!(key in list)) return
    delete list[key]
    config[listOf(kind)] = list
    await writeRawConfig(configPath, config)
  } catch {
    // No config to update — skip
  }
}

export async function uninstallPackage(kind, key, projectDir, { global = false } = {}) {
  const entry = (await loadRegistry())[listOf(kind)]?.[key]
  if (!entry) throw new Error(`The ${kind} "${key}" is not installed.`)

  try {
    const dirToRemove = entry.cacheDir ?? (entry.local ? null : entry.path)
    if (dirToRemove) {
      const stat = await fs.lstat(dirToRemove)
      if (stat.isSymbolicLink()) {
        await fs.unlink(dirToRemove)
      } else {
        await fs.rm(dirToRemove, { recursive: true, force: true })
      }
    }
  } catch { /* already gone */ }

  await removePackage(kind, key)
  await removeEnabled(projectDir, kind, key, global)
}
