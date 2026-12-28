---
type: module
title: test
description: The test harness exported as @darkrymit/crunes-cli/test and /test/register — Node module loader hooks that resolve @utils, @lib/*, @plugin/*, and @project/* so rune tests run directly in Node without booting an isolate.
tags: [module, testing, hooks]
resource: src/test/
---

# test

Exposes `setupCrunesTest`, `installCrunesTestHooks`, and `setCrunesTestRoots` via the `@darkrymit/crunes-cli/test` and `@darkrymit/crunes-cli/test/register` package exports, with matching `.d.ts` files shipped in `dist/types/test/`.

## How it works

`register.js` installs `node:module` `registerHooks` to intercept `@utils`, `@lib/<name>`, `@plugin/*`, and `@project/*` imports. `index.js` (`setupCrunesTest`) wires real host `createUtils` (bound to a temporary directory and optional permission checker) plus per-test `mocks` and `libraries` into `globalThis.__CRUNES_TEST_UTILS__` and `globalThis.__CRUNES_TEST_LIBRARIES__`, returning `{ utils, cleanup }`.

## Gotchas

**Mock `@lib/<name>` before importing the rune.** Because ESM module exports are fixed at import time, tests must call `setupCrunesTest({ libraries: { name: { ... } } })` before dynamically importing the rune under test.
