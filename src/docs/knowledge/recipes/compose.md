---
type: recipe
title: Let runes work together
description: "Ways to share logic between runes and projects, from a setting to a rune that calls others."
---
# Let runes work together

Take the lightest that fits:

| Way | For | What to know |
|---|---|---|
| **`vars` and `config.local.json`** | The same rune, set up differently in each project | A plain `allow` replaces the plugin's list, `allow+` adds to it. See [change the config](/recipes/change-config.md) |
| **The shell** | One after the other | `crunes run a && crunes run b` |
| **`rune.exec`, `rune.spawn`, `rune.job.start`** | One rune that uses the result of others | `exec` needs `rune.run:<key>`, a job `rune.job.start:<key>`, and a REPL of another rune `rune.repl:<key>`. A chain of runes that wait for each other must not get too deep; one that keeps going starts itself as a job. Give a rune that calls itself a `timeout` |
| **A library** | Functions several runes import | See [write a library](/recipes/write-library.md) |
| **A sandboxed rune that starts a script** | Custom Node code of a project behind a shared rune | The rune checks arguments and needs `shell.run:node *` |
| **A global rune with a store of its own** | Lists, timers or caches across projects | It also works in folders without a project. Several projects may use it at once, so let one file say who is at work |
| **A file named in the call** | Data the user brings | Take paths in it as relative to that file, and keep what crunes remembers in `@local-cache` |

Keep the core of a plugin in a file that does not import `@utils`, or hand it `{ fs, sqlite }`. It can then be tested alone.

The functions are in [rune](/utils/rune.md).
