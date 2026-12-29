---
type: recipe
title: Write a first rune
description: "From nothing to a tested rune: create it, say what it takes, let it read files, and return results others can use."
knowledge_base_template: mustache
---
# Write a first rune

This one counts the lines of the files that match a pattern.

{{{^project}}}
There is no `.crunes/config.json` in this folder yet, so start with that:

```bash
crunes -y init
```

{{{/project}}}
## 1. Create it

```bash
crunes -y create lines --format markdown
```

That writes the rune, a test beside it, and its entry in `.crunes/config.json`. `-y` stands before `create`, because it belongs to crunes.

## 2. Write it

```js
// .crunes/runes/lines/src/index.rune.js
import { fs, rune, section } from '@utils'

export function args(b) {
  return b.positional('<files...>', 'Files to count').option('--min <n>', 'Leave out shorter ones', '0')
}

export async function run(args) {
  const stop = rune.guard(args)
  if (stop) return stop

  const rows = []
  for (const file of args.files) {
    const count = (await fs.read(file)).split('\n').length
    if (count >= Number(args.min)) rows.push([file, count])
  }
  return section.create('lines', { type: 'table', columns: ['File', 'Lines'], rows })
}
```

- [args](/exports/args.md) says what the rune takes (`crunes docs exports` lists all lifecycle exports). Its help, Tab and the check for misspelled options come from there.
- Run `crunes types` once in the project to sync `.crunes/types/` and `.crunes/jsconfig.json` for `@utils`, lifecycle JSDoc types, and installed `@lib/*` editor autocompletion.
- `rune.guard(args)` comes first. It answers `--help` and a call without the files, before anything is read or changed.
- A [section](/utils/section.md) of the type that fits the data, here a table, gives people columns and programs values.

## 3. Allow it

A rune may do nothing until its entry in the config says so. Run it, and the refusal names the command that would allow it:

```bash
crunes run lines README.md # ends with status 77
crunes permissions allow lines 'fs.read:**/*.md'
crunes run lines README.md
```

Allow what the rune is for, and not more. See [blocked](/recipes/blocked.md).

## 4. Check it

```bash
crunes docs rune lines
crunes run lines --help
crunes run lines
crunes run --time --format json lines README.md
```

Without files it shows its help too. The last call shows what programs get, and how long it took. Then [test it](/recipes/test-a-rune.md).
