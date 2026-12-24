import { readdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { getSqliteBasePath, getLocalBase } from '../store/index.js'
import { ofEachPlugin, storageKey } from '../store/storage-key.js'

export function getSqlitePluginDir(pluginId) {
  return path.join(getSqliteBasePath(), 'plugins', pluginId)
}

async function databasesIn(folder, scope, pluginId = null) {
  let entries
  try { entries = await readdir(folder, { withFileTypes: true }) } catch { return [] }
  const place = scope === 'global-plugin' ? '@global-plugin-sqlite' : pluginId ? '@local-plugin-sqlite' : '@local-sqlite'
  return entries.filter(e => e.isFile() && e.name.endsWith('.sqlite')).map(entry => {
    const name = entry.name.slice(0, -'.sqlite'.length)
    return {
      key: storageKey(scope, { projectId: null, pluginId, name }),
      scope,
      pluginId,
      location: `${place}${pluginId ? `/${pluginId}` : ''}/${name}`,
      name,
      path: path.join(folder, entry.name),
    }
  })
}

/** What `sqlite list` shows: this project's databases, then those plugins keep for every project. */
export async function listSqliteDbs(projectDir, { plugin } = {}) {
  const local = path.join(getLocalBase(projectDir), 'sqlite')
  const databases = [
    ...await databasesIn(path.join(local, 'project'), 'local'),
    ...await ofEachPlugin(path.join(local, 'plugins'), (folder, id) => databasesIn(folder, 'local-plugin', id)),
    ...await ofEachPlugin(path.join(getSqliteBasePath(), 'plugins'), (folder, id) => databasesIn(folder, 'global-plugin', id)),
  ]
  return databases.filter(d => plugin === undefined || (d.pluginId !== null && (plugin === true || d.pluginId === plugin)))
}

async function findDatabase(id, projectDir, options) {
  const databases = Object.fromEntries((await listSqliteDbs(projectDir, options)).map(d => [d.key, d]))
  return databases[resolveKey(id, databases)]
}

export function resolveKey(id, databases) {
  if (id in databases) return id
  const matches = Object.keys(databases).filter(k => k.startsWith(id))
  if (matches.length === 1) return matches[0]
  if (matches.length === 0) throw new Error(`No SQLite database matching "${id}".`)
  throw new Error(`Ambiguous id "${id}" — matches: ${matches.join(', ')}.`)
}

export async function deleteSqliteDb(id, projectDir, options) {
  const { path: dbPath, name } = await findDatabase(id, projectDir, options)
  for (const suffix of ['', '-wal', '-shm']) await rm(dbPath + suffix, { force: true })
  return { name }
}

export async function querySqliteDb(id, sql, projectDir, options) {
  const { path: dbPath } = await findDatabase(id, projectDir, options)
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    return db.prepare(sql).all()
  } finally {
    db.close()
  }
}
