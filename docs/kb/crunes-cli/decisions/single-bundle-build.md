---
type: decision
title: One esbuild bundle, and runes stay on disk
description: The whole of src/ compiles to a single gitignored dist/crunes.cjs, started by a small dist/cli.js, while rune files are read from disk at runtime so editing one needs no rebuild.
tags: [build, esbuild, distribution]
resource: build.mjs
---

# One esbuild bundle, and runes stay on disk

`npm run build` produces a single `dist/crunes.cjs` containing all of `src/`, and `dist/cli.js`, a few lines that turn on Node's compile cache and start it. Both are gitignored, never committed, and rebuilt by CI on a tag before publish.

It is CommonJS although the source is ES modules, because esbuild then runs each module, and loads each Node module, on first use. Built as ES modules split into chunks, a small rune spent a third of its time finding some 40 files and preparing Node's `http` module, which loads its whole web client as soon as an ES module imports it. The compile cache also only pays off with one file: with chunks it made `run` no faster. It lives in crunes' own folder, because a cache in a shared temporary folder could be filled by someone else.

Some parts sit beside it. The pages and data behind `crunes docs` are in `dist/knowledge/`. The large libraries that few runes use (archives, YAML, CSV, XML, WebSocket, file watching, database drivers) are each built into a file under `dist/vendor/`, read on first use: with all of them in the sandbox's own file, every run paid for reading them. `package.json` finds those files through its `#vendor/*` import.

The only dynamic `import()` left at runtime is in the Commander action handlers, which are lazy so that startup does not pay for every command's module graph — see [lazy command handlers](/modules/cli.md).

## Runes are not bundled

Rune files — `.crunes/runes/*.js` and the runes inside plugins — are **read from disk at runtime** and compiled into the isolate. They cannot be bundled: they are user content that did not exist when the CLI was built.

The useful consequence is that **editing a rune requires no rebuild**, and editing `src/` requires one. This catches people out in exactly one direction: a change to CLI behaviour that appears to do nothing is almost always an unbuilt `src/`. See [dist must be rebuilt](/gotchas/dist-rebuild.md).

## Why a single file

Startup time is the constraint. A CLI an agent calls repeatedly in a loop pays its module-resolution cost on every call, and resolving a tree of hundreds of files through Node's resolver is measurably worse than reading one. Bundling also removes any chance of a partially-installed dependency tree producing a half-working CLI.

## What it costs

**The bundled libraries are invisible to npm.** They are devDependencies, so `npm audit --omit=dev` never mentions them although users run them. The build records what it bundled, and `npm run audit:bundled` checks that list.

**Stack traces point into the bundle.** A runtime error names a line in `dist/crunes.cjs` rather than in `src/`, so debugging from a user's report means mapping back by hand.

**`dist/` is a build artifact that looks like source.** It sits in the working tree, it is valid JavaScript, and it is tempting to edit when a fix is needed quickly. Every such edit is destroyed by the next build, silently, and the fix appears to regress for no reason.

**The generated API JSON is a build output too.** `src/docs/generated/` is produced by the same build from the TypeScript declarations, so a new method on a `.d.ts` is undocumented until the next build — a one-cycle lag accepted in exchange for documentation lookups that are a file read rather than a TypeScript compilation.
