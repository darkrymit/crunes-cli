---
type: recipe
title: Test a rune
description: "Run a rune in a test without crunes around it, with a folder, settings, permissions and libraries of its own."
---
# Test a rune

`crunes create` writes a test beside the rune. It uses the test runner of Node:

```bash
node --test .crunes/runes/*/test/*.test.js
```

The package `@darkrymit/crunes-cli` has to be installed in the project for it: `npm install -D @darkrymit/crunes-cli`.

## What setupCrunesTest does

`setupCrunesTest({ cwd })` makes `@utils` work in a plain Node program, in the folder you give. Import the rune after that, call `run` with the arguments it would get, and look at the sections. `env.cleanup()` puts everything back.

- Files, caches and SQLite databases work in that folder as they do in a rune.
- Test the ordinary case, and what `rune.guard` answers: help, an unknown command, a missing positional.
- A rune that imports a library gets a stand-in: `setupCrunesTest({ libraries: { db: { db: { connect: async () => … } } } })`.
- Keep the part that decides things in a file without `@utils`. It can then be tested without any of this.

## Then the real thing

A test does not know the permissions of the real rune. Run it once with `crunes run`, which refuses what the config does not allow.
