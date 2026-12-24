---
type: recipe
title: Choose what to build
description: "Whether a task needs a rune at all, and then which kind: sandboxed or script, run, REPL or job, own rune, template, plugin or library."
---
# Choose what to build

## Does it need a rune?

A rune pays off when a task is done again and again, when a program or an AI reads its result, or when code should run without access to everything. For something done once, a plain command is enough.

## Sandboxed or script

| | Sandboxed rune, `*.rune.js` | Script rune, such as `.py`, `.sh`, `.js` or a program |
|---|---|---|
| **Access** | Nothing, except what `permissions` allow | Everything you may do yourself |
| **In a plugin** | Runs after its permissions were accepted | Stays blocked until each user trusts it with `crunes plugin trust` |
| **Take it for** | Reading files, web pages and databases, npm packages that also run in browsers, calling other runes | Tools of the project, a `.venv`, npm packages that need Node, long shell pipelines |

Start with a sandboxed one. See [rune files](/reference/rune-files.md) and [script runes](/reference/script-runes.md).

## Run, REPL or job

- **`crunes run`** starts, answers and ends. Nearly everything is this.
- **`crunes repl`** keeps the rune alive between inputs, for example with an open connection. It needs a `repl` block with permissions of its own. See [repl](/exports/repl.md).
- **A job** goes on in the background after the command has ended, such as a server: `rune.job.start` or `shell.job.start` in a rune, then `crunes job list`, `crunes job kill <id>` and `crunes job clear`.

## Where it belongs

- **In the project**, in `.crunes/runes/`: it knows this project's folders, services or habits.
- **Template**: each project needs its own copy to change. `crunes template apply <template> --as <key>`.
- **Plugin**: several projects use the same tool unchanged. See [write a plugin](/recipes/write-plugin.md).
- **Library**: several runes import the same functions, and there is nothing to run. See [write a library](/recipes/write-library.md).
- **Global**, with `-g`: only when it is safe in every folder, because its permissions count in every folder.

A plugin that reads one project's paths ends up needing settings everywhere. Keep that in the project, or make it a template.
