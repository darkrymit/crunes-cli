---
type: module
title: types
description: Build-time assembly of dist/types/crunes.d.ts from the rune API declarations so editor autocompletion and crunes types stay in sync with crunes docs without redeclaring standard DOM or Node globals.
tags: [module, types, typescript, editor]
resource: src/types/
---

# types

Assembles `dist/types/crunes.d.ts` directly from `src/rune/api/types-{utils,lifecycle,globals}/` during `node build.mjs`. The same file is exported via `@darkrymit/crunes-cli/types` and copied into projects by `crunes types` (`src/core/commands/types.js`) alongside generated `declare module '@lib/<name>'` blocks from installed libraries.

## Boundary

`build-types.js` deliberately omits standard Web API globals (`fetch`, `Response`, `URL`, `crypto`, etc.) so `crunes.d.ts` never collides with TypeScript's built-in `DOM` lib or `@types/node` in user projects. Only crunes-specific globals (`RuneSection`, `Logger`/`logger`, `CRUNES_PLUGIN_ROOT`), lifecycle JSDoc types (`ArgBuilder`, `ParsedArgs`, etc.), and `declare module '@utils'` are emitted.
