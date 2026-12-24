---
type: recipe
title: Make a rune good to use
description: "What makes a rune safe and predictable for people, programs and AI: help first, one meaning for each result, and nothing left open."
---
# Make a rune good to use

## Help comes first

Start `run` with `const stop = rune.guard(args); if (stop) return stop`. It catches `--help`, a missing command and missing positionals. Anything before it also happens when someone only asks for help.

A bare rune with commands shows its help and does nothing else. crunes itself refuses options and commands that `args` does not declare; a rune that passes options on says so with `allowUnknownOptions()`, and one that takes free text beside its commands declares a positional for it.

## Sections with a name

Return `section.create(name, data)`. The name lets a caller take a part of the result: `crunes run -s <name> <key>`. It is not printed; set `title` for a heading. Take the type that fits: a table as `table` gives programs values, a table drawn in Markdown gives them text. Long work can show parts early with `section.emit`.

## Problems instead of errors

A check that finds something has not failed. Return what it found as data, and throw only when the check itself could not be done:

```js
// .crunes/runes/todo/src/index.rune.js
import { fs, section } from '@utils'

export async function run() {
  const text = await fs.read('notes.txt')
  const items = text.split('\n').flatMap((line, i) => line.includes('TODO')
    ? [{ severity: 'error', message: line.trim(), file: 'notes.txt', line: i + 1 }] : [])
  return section.create('todo', { type: 'problems', items })
}
```

One entry with the severity `error` ends the run with status 1, warnings alone do not. Programs get the list in both cases.

## Leave nothing open

Export `dispose()` when `run` opens a database, a server or a file, and `disposeRepl()` for a session. crunes calls it however the rune ends. See [run](/exports/run.md).

## Settings of the project

Read them with `vars.read(name, fallback)` from `vars` in the rune's entry. Do not invent a config file of your own: `vars` go through the same [layers](/reference/config.md#config-layers) as everything else, so each person can change one in `config.local.json`.
