import { readFile, readdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { getCacheBasePath, getLocalBase } from '../store/index.js'
import { ofEachPlugin, storageKey } from '../store/storage-key.js'

export function getCachePluginDir(pluginId) {
  return path.join(getCacheBasePath(), 'plugins', pluginId)
}

async function bucketsIn(folder, scope, pluginId = null) {
  let entries
  try { entries = await readdir(folder, { withFileTypes: true }) } catch { return [] }
  return entries.filter(e => e.isDirectory()).map(({ name }) => {
    const place = scope === 'global-plugin' ? '@global-plugin-cache' : pluginId ? '@local-plugin-cache' : '@local-cache'
    return {
      key: storageKey(scope, { projectId: null, pluginId, name }),
      scope,
      pluginId,
      location: `${place}${pluginId ? `/${pluginId}` : ''}/${name}`,
      name,
      path: path.join(folder, name),
    }
  })
}

/** What `cache list` shows: this project's buckets, then those plugins keep for every project. */
export async function listCacheBuckets(projectDir, { plugin } = {}) {
  const local = path.join(getLocalBase(projectDir), 'caches')
  const buckets = [
    ...await bucketsIn(path.join(local, 'project'), 'local'),
    ...await ofEachPlugin(path.join(local, 'plugins'), (folder, id) => bucketsIn(folder, 'local-plugin', id)),
    ...await ofEachPlugin(path.join(getCacheBasePath(), 'plugins'), (folder, id) => bucketsIn(folder, 'global-plugin', id)),
  ]
  return buckets.filter(b => plugin === undefined || (b.pluginId !== null && (plugin === true || b.pluginId === plugin)))
}

async function findBucket(id, projectDir, options) {
  const buckets = Object.fromEntries((await listCacheBuckets(projectDir, options)).map(b => [b.key, b]))
  return buckets[resolveKey(id, buckets)]
}

export function resolveKey(id, buckets) {
  if (id in buckets) return id
  const matches = Object.keys(buckets).filter(k => k.startsWith(id))
  if (matches.length === 1) return matches[0]
  if (matches.length === 0) throw new Error(`No cache bucket matching "${id}".`)
  throw new Error(`Ambiguous id "${id}" — matches: ${matches.join(', ')}.`)
}

export async function clearCacheBucket(id, projectDir, options) {
  const { path: bucketPath, name } = await findBucket(id, projectDir, options)
  return { removed: await removeExpired(bucketPath), name }
}

export async function clearAllCacheBuckets(projectDir, options) {
  const buckets = await listCacheBuckets(projectDir, options)
  const removed = await Promise.all(buckets.map(b => removeExpired(b.path)))
  return { removed: removed.reduce((sum, n) => sum + n, 0), buckets: buckets.length }
}

async function removeExpired(bucketPath) {
  let removed = 0
  try {
    const files = await readdir(bucketPath)
    const now = Date.now()
    const results = await Promise.all(
      files.filter(f => f.endsWith('.json')).map(async f => {
        const fp = path.join(bucketPath, f)
        try {
          const entry = JSON.parse(await readFile(fp, 'utf8'))
          if (entry.expiresAt !== null && now > entry.expiresAt) {
            await rm(fp)
            return true
          }
        } catch { /* skip unreadable */ }
        return false
      })
    )
    removed = results.filter(Boolean).length
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
  }
  return removed
}

export async function deleteCacheKey(id, keyName, projectDir) {
  const { path: bucketPath, name } = await findBucket(id, projectDir)
  try {
    await rm(path.join(bucketPath, `${keyName}.json`))
  } catch (e) {
    if (e.code === 'ENOENT') throw new Error(`Key "${keyName}" not found in cache bucket "${name}".`)
    throw e
  }
  return { name }
}

export async function deleteCacheBucket(id, projectDir) {
  const { path: bucketPath, name } = await findBucket(id, projectDir)
  await rm(bucketPath, { recursive: true, force: true })
  return { name }
}
