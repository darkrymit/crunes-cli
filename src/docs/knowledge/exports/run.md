---
type: export
title: run(args)
description: "What a rune does when it is run, with the arguments it gets and the cleanup after it."
---
# run(args)

The entrypoint `export async function run(args)` executes the rune's main script lifecycle, receiving a parsed, type-coerced arguments object.

## Parsed Arguments Structure

Inside `run(args)`, the `args` parameter contains:
- **`args.$command`** *(string)*: The space-separated matched command path (e.g. `"remote add"`). Always present — `""` at the root level.
- **`args.$commands`** *(string[])*: The array of matched command levels (e.g. `["remote", "add"]`). Always present — `[]` at the root level.
- **`args._`** *(string[])*: All data positionals (command tokens are stripped, so `args._[0]` is always the first positional argument after the matched command path).
- **`args.$rest`** *(string[])*: Unmapped positional arguments that were not bound to named positionals.
- **`args.$raw`** *(string[])*: The exact raw string array before parsing.
- **Named Options/Positionals**: Automatically mapped values from flags and positionals.

## Parameter Mapping (Unified Example)

Consider a rune configured with the following command structure:
```
my-rune [--verbose] remote add <name> <url> [--fetch]
```

When a user runs the command:
```bash
crunes run my-rune remote add origin https://github.com/foo/bar.git --fetch
```

The parsed `args` object will look like this:
```json
{
  "$command": "remote add",
  "$commands": ["remote", "add"],
  "name": "origin",
  "url": "https://github.com/foo/bar.git",
  "fetch": true,
  "verbose": false,
  "_": ["origin", "https://github.com/foo/bar.git"],
  "$rest": [],
  "$raw": ["remote", "add", "origin", "https://github.com/foo/bar.git", "--fetch"]
}
```

## Subcommand Routing in run(args)

You can route your code execution based on the matched command path in `args.$command`:

```javascript
import { section } from '@utils'

export async function run(args) {
  // 1. Root level command logic
  if (!args.$command) {
    return section.create('root', { type: 'markdown', content: 'Root command' })
  }

  // 2. Subcommand routing
  switch (args.$command) {
    case 'remote add':
      // Access named positionals and options directly
      return section.create('remote', {
        type: 'markdown',
        content: `Adding remote ${args.name} at ${args.url} (fetch: ${args.fetch})`
      })

    case 'remote remove':
      return section.create('remote', {
        type: 'markdown',
        content: `Removing remote ${args.name}`
      })

    default:
      throw new Error(`Unknown command: ${args.$command}`)
  }
}
```

What stands before the rune key belongs to crunes and what follows it to the rune, see [calling runes](/reference/calling.md).

## dispose() — Guaranteed Teardown

Export an optional `dispose()` function to run cleanup logic after `run()` completes or throws, before the isolate tears down. Errors thrown by `dispose()` are swallowed.

```js
let db = null

export async function run(args) {
  db = await sqlite.open(args.db, 'books')
  return await execQuery(db, args.query)
}

export async function dispose() {
  if (db) { await db.close(); db = null }
}
```

This is equivalent to wrapping your entire `run()` body in a `try/finally` — but cleaner. The `try/finally` pattern still works if you prefer it.

{{api}}
