---
type: reference
title: Rune files
description: "What a rune file looks like, in both ways to run it, and what it can import."
---
# Rune files

Crunes execute inside an isolated sandbox (`isolated-vm`). Runes are ESM modules with two primary execution modes: **run** (one-shot) and **repl** (interactive session).

Scaffold a new rune with `crunes create`. Without a terminal, `--format` is `markdown` unless you say otherwise; `--path` defaults to `.crunes/runes/<key>/src/index.rune.js` if omitted — the `.rune.js` suffix is what runs a file in the isolate. `-y`/`--yes` is a global flag, so it goes **before** the subcommand:
```bash
crunes -y create my-rune --format markdown
```

`crunes create` does not write a `permissions` block. Grants live in `.crunes/config.json` under `runes.<key>.run.permissions.allow` — not in the rune file — so add them there once you know what the rune touches. See [permissions](/reference/permissions.md).

**Run mode** — export `args` to declare a schema and `run` to execute. `--help` is answered by crunes as long as `args` does not declare it. Once it does, as below, the rune has to answer it itself, at the top of `run(args)`. This example also shows `args(builder)` reading `vars` at schema-build time to compute a dynamic option (`--profile`), a common pattern for anything with a "profile"/"environment" concept:

```javascript
import { vars, rune } from '@utils'

export function args(builder) {
  const profiles = vars.read('deploy_profiles', ['staging', 'production'])
  return builder
    .option('-h, --help', 'Show help')
    .option('--profile <name>', `Deployment profile (${profiles.join('|')})`, profiles[0])
    .option('--verbose', 'Verbose output', false)
    .command('remote', 'Manage git remotes', remote => {
      remote.command('add', 'Add a remote', add => {
        add.positional('<name>', 'Remote name')
           .positional('<url>', 'Remote URL')
      })
    })
}

export async function run(args) {
  if (args.help) return rune.helpSection()
  if (args.$command === 'remote add') {
    return `Adding remote ${args.name} at ${args.url}`
  }
}
```

**repl mode** — export `repl` + `inputRepl` for an interactive session. The isolate stays alive across inputs; use module-level variables as session state:

```javascript
import { section, md } from '@utils'

let count = 0

export async function repl() { return 'counter> ' }

export async function inputRepl(input) {
  if (input.type === 'eof') return { type: 'done' }
  if (input.type === 'line' && input.text === 'inc')
    section.emit(section.create('result', { type: 'markdown', content: md.p(`count: ${++count}`) }))
}
```

## Import System

- **`from '@utils'`** — The standard utility namespace. Always available.
- **`from './relative'`** — Relative to the current rune file. A rune of a project needs `fs.read` for it, a rune of a plugin does not.
- **`from '@project/path'`** — Import from the project root. Requires `fs.read:<path>` permission.
- **`from '@plugin/path'`** — Plugin runes only. Resolves from the plugin's own root directory.
- **`from '<package>'`** — An npm package, with `module:<package>` in `allow`. Install it for the runes of a project with `npm install --prefix .crunes <package>`; plugins list it under `dependencies`. The version for browsers is used, and one that needs Node fails with a line saying so.
- **`from '@lib/<name>'`** — An installed [library](/recipes/write-library.md).
- **`from 'node:fs'` / `node:path` / etc.** — Always blocked. Use the `@utils` equivalents instead.

## Without Node

The sandbox has the web standards, as Node does: `fetch`, `URL`, streams, `crypto.subtle`, `File`, `structuredClone` and more, see [globals](/globals/index.md). There is no `Buffer`, `process` or `require`:

- Text and bytes: `new TextEncoder().encode(text)` and `new TextDecoder().decode(bytes)`.
- Join pieces: `await new Blob([a, b]).bytes()`. Hex and base64: [codec](/utils/codec.md).
- Text in pieces: one decoder with `{ stream: true }`, or `stream.pipeThrough(new TextDecoderStream())`. A new decoder for each piece breaks characters.
- A body can be read once. Call `clone()` first to read it twice.
