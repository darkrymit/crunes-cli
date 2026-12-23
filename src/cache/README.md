# cache

Rune-visible cache store: named key/value buckets backed by individual JSON files, with a central registry at `~/.crunes/cache.json`. Full docs: `docs/kb/crunes-cli/modules/cache.md`

## Files

- **index.js** — Path helpers: `getCachePluginDir(pluginId)`. Registry: `loadCacheBuckets()`, `upsertCacheBucket(resolvedPath, opts)`, `listCacheBuckets()`, `listLocalCacheBuckets(projectDir)`, `listAllCacheBuckets(projectDir, { plugin })` — both, `resolveKey(id, buckets)`. Mutations: `clearCacheBucket(id, projectDir, { plugin })` and `clearAllCacheBuckets(projectDir, { plugin })` — remove expired keys. `deleteCacheKey(id, keyName, projectDir)` — deletes a single key. `deleteCacheBucket(id, projectDir)` — deletes an entire bucket.
- **commands/list.js** — `handler({ projectDir, plugin })` — lists cache buckets with optional plugin filter.
- **commands/clear.js** — `handler({ id, projectDir, plugin })` — clears expired keys from a cache bucket, or from every one without `id`.
- **commands/delete.js** — `handler({ id, yes, projectDir })` — deletes a cache bucket with confirmation.
- **commands/unset.js** — `handler({ id, key, projectDir })` — deletes a specific key from a cache bucket.

## Related Modules

- `store` — `getCacheBasePath()` and `getCacheJsonPath()` resolve bucket and registry paths. `storage-key.js` generates scoped storage keys.
- `rune` — `api/cache.js` calls `upsertCacheBucket` when runes open a cache handle.
