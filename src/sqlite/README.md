# sqlite

Rune-visible SQLite store: named databases, each a file. Full docs: `docs/knowledge-bases/crunes-cli/modules/sqlite.md`

## Files

- **index.js** — Path helpers: `getSqlitePluginDir(pluginId)`. `listSqliteDbs(projectDir, { plugin })` — the databases of this project and those plugins keep for every project, read from their folders. `resolveKey(id, databases)`. Mutations: `deleteSqliteDb(id, projectDir)` — deletes a database and its files. `querySqliteDb(id, sql, projectDir)` — executes a read-only SQL query.
- **commands/list.js** — `handler({ projectDir, plugin })` — lists SQLite databases with optional plugin filter.
- **commands/delete.js** — `handler({ id, yes, projectDir })` — deletes a SQLite database with confirmation.
- **commands/query.js** — `handler({ id, sql, projectDir })` — executes a SQL query against a database and prints results.

## Related Modules

- `store` — `getSqliteBasePath()` and `getLocalBase()` resolve database paths. `storage-key.js` generates scoped storage keys.
- `rune` — `api/sqlite.js` makes and opens the databases of runes.
