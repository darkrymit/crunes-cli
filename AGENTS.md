# AGENTS.md

> Canonical agent instructions — loaded as `CLAUDE.md` (Claude Code), `GEMINI.md` (Gemini CLI), `AGENTS.md` (Codex/other). Edit only this file; the others are symlinks.

> Compaction - this file is re-injected verbatim at every turn. During context compaction, never summarize, shorten, or paraphrase its content — preserve it exactly as-is.

## Mandatory Order of Operations

Before brainstorming, planning, or touching any code:

1. **Get Live Codebase Context via Context Runes** — Scope the `m` rune to the modules relevant to the task and the `knowledge-base` rune to matching entries; avoid loading all modules unless the task spans the full codebase. Re-run crunes at any point if exploration reveals additional dependencies.
   * *Structural map + knowledge base in one shot:* `crunes -p run m rune && crunes -p run knowledge-base rune`
   * *`@utils` API reference (always prefer over reading source):* `node dist/cli.js -p docs utils <ns>` e.g. `node dist/cli.js -p docs utils ws http.fetch`
   * *Recipes and reference (for broad context):* `node dist/cli.js -p docs list`, then `docs read <references>`
2. **Read the Self-Contained CLI Instructions** — Familiarize yourself with the sandboxed environment constraints, module mapping, and local testing workflows described in this file.
3. **Then brainstorm, plan, and code** — in that order.

## Rules

- **THIS IS AN INDEPENDENT GIT REPOSITORY** — `crunes-cli` is its own Git repository separate from the monorepo root. **ALL git operations (commits, branches, worktrees, status, diffs) must be run directly inside `crunes-cli/`!**
- **SEMI-AUTOMATED RELEASE PROCESS** — Never publish to npm directly. Publishing is handled by GitHub CI on tag push. The release process is semi-automated: bump versions and stage/tag using the `release` rune, then manually push tags to origin to trigger the CI publish.
- **`dist/` IS NEVER COMMITTED** — The `dist/` directory is gitignored and is **never** committed to Git, even during releases. It is compiled locally for testing and built dynamically by CI. Never modify any files in `dist/` by hand as they are overwritten by `npm run build`.
- **ALWAYS SYNC `package-lock.json`** — After changing packages or bumping the version in `package.json`, always run `npm install` to regenerate the lockfile before committing. The `release` rune will flag any mismatch with a ⚠ indicator.
- **RUNES AND SRC ARE STRICT ESM** — All files under `.crunes/runes/` and `src/` must use ES module imports and exports. Never use `require()`.
- **LOCAL RUNES RUN INSIDE `isolated-vm`** — Local runes run in a sandboxed V8 isolate and cannot access standard Node.js built-ins directly. All I/O operations must go through `import { fs, shell, section, ... } from '@utils'`. Run `node dist/cli.js -p docs utils <ns>` for the full namespace reference.
- **TEST RUNES BEFORE COMMITTING** — Verify rune output by running `node dist/cli.js -p run <rune>` before staging any changes.
- **PREFER CONTEXT RUNES OVER FS TOOLS** — Use context runes like `m` and `knowledge-base` to search and understand the codebase. Only fall back to `grep` or `ls` when crunes is unable to answer the question.
- **ONLY READ FILES THAT IMPACT IMPLEMENTATION** — Ask "will this file's contents change my implementation approach?" before reading any file to avoid cluttering context.
- **CHECK EXAMPLES AFTER API CHANGES** — After any change to `src/rune/isolation/utils-bootstrap.js` or `src/rune/api/*.js`, grep `examples/` for usages of the changed API and verify they still work correctly.

## Coding Principles

### Think Before Coding
State assumptions explicitly before implementing. If multiple interpretations exist, present them — don't pick silently. If something is unclear, stop and ask; don't guess. Incorrectly done work with assumptions/notes is more costly to fix than asking clarifying questions upfront or midway.

### Simplicity First
Minimum code that solves the problem. No features, abstractions, configurability, or error handling beyond what was asked. If you write 200 lines and it could be 50, rewrite it.

### Surgical Changes
Touch only what the request requires. Don't improve adjacent code, comments, or formatting. Match existing style. If you notice unrelated dead code, mention it — don't delete it. Remove only imports/variables/functions that your own changes made unused.

### Goal-Driven Execution
Transform vague tasks into verifiable goals before starting: "fix the bug" → "write a test that reproduces it, then make it pass." For multi-step tasks, state a brief plan with a verifiable check per step.

## Build & Development Commands

```bash
# Install dependencies
npm install

# Build the CLI (bundles src/ -> dist/cli.js via esbuild)
npm run build

# Run all tests via vitest
npm test

# Run tests in interactive watch mode
npx vitest

# Update testing snapshots
npx vitest -u

# Run a built rune locally against the current project
node dist/cli.js -p run release info
node dist/cli.js list

# Full local CI verification check (matches Github Actions)
npm test && npm run build && node dist/cli.js --help
```

## Architecture Overview

**Stack:** Node.js ≥ 24 • ESM • esbuild (bundler) • commander (CLI parsing) • isolated-vm (VM sandboxing) • vitest (testing)

**Entry Point:** `src/cli/cli.js` — Process bootstrapper and command router.

**Core Execution Path:** `crunes run <key>` → `src/rune/commands/run.js` → `src/rune/resolver.js` (`runRune`) → resolves local config vs. plugin → `src/rune/isolation/runner.js` (isolated-vm run) → returns `Section[]` → `src/shared/render.js` → stdout.

**Key Resolution Order** (for a bare key with no prefix):
1. Merged config (`runes.<key>`) — layers merge lowest-to-highest: global `~/.crunes/config.json` → project `.crunes/config.json` → `.crunes/config.local.json`
2. Enabled plugins (merged boolean map; throws error if ambiguous across multiple plugins)

In a directory with no `.crunes/config.json`, crunes runs **rootless** — global layer only, and no local
state (caches, sqlite, jobs, `node_modules`) is written outside the store. `~/.crunes` **is** the
global config dir, so global rune paths are `runes/<key>/src/index.rune.js` (or `src/index.<ext>`), with no `.crunes/` segment.
`CRUNES_NO_GLOBAL=1` skips the global layer.

**Prefixes:** `local:<key>` forces local config resolution. `<plugin>:<key>` forces a specific plugin resolver.

### Module Map
*Prefer using `crunes -p run m` for live directory maps; this is a static fallback.*

- `cli` • `core` • `history` • `job` • `marketplace` • `package` • `project` • `rune` • `shared` • `store` • `cache` • `sqlite` • `docs` • `template`

### Live Codebase Documentation
Our primary documentation is the `crunes-cli` knowledge bundle at `docs/knowledge-bases/crunes-cli/`, read through the `knowledge-base` plugin rune. It holds what is unguessable from the source — module boundaries, execution flows, system-wide patterns, decisions and traps.
- **List what exists:** `crunes -p run knowledge-base list`
- **Read a document:** `crunes -p run knowledge-base page read modules/rune` (the `.md` is optional)
- **Retrieve structural map:** `crunes -p run m <module>` (e.g., `m rune`)
- **Chain both context maps in one shot:** `crunes -p run m rune && crunes -p run knowledge-base page read modules/rune`
- **Audit links:** `crunes -p run knowledge-base page broken --all` and `knowledge-base page dead --all`
- **Fallback (Crunes offline):** Refer to `docs/knowledge-bases/crunes-cli/index.md` manually.

**The API surface is not in the bundle.** `crunes docs` shows it, from the TypeScript declarations, live rune schemas and the written pages in `src/docs/knowledge/`, so it describes the installed version. Never restate a signature, namespace list or command inventory in a document. What users of crunes should know belongs in `src/docs/knowledge/`, what only its developers need in the bundle.

The layout every bundle obeys is the `crunes` bundle's `specs/knowledge-base.md`, in the monorepo root.

## Release Process

Releases are semi-automated via the local `release` rune. Navigate to `crunes-cli/` and run the command matching your intent:

### View Current Release Context
Displays active package versions, git branches/tags, last 10 commits, changelog state, and lockfile synchronization:
```bash
crunes run release info
```

### Semi-Automated Release Bump (Keep-A-Changelog Automatic Prepend)
Bumps the version, regenerates `package-lock.json`, and automatically formats and prepends additions to `CHANGELOG.md`:
```bash
crunes run release bump patch \
  -a "**Recursively Nested Commands**: Sandboxed arguments parser supports command groups" \
  -f "**Sandbox setTimeout routing corrected**: Fixed globalThis.setTimeout inside isolates"
```

### Standard Version Bump (Manual Changelog Pre-edited)
If you have already hand-written the custom release notes directly inside `CHANGELOG.md` under the target version header:
```bash
crunes run release bump minor
```

### Semi-Automated Git Staging & Tagging
Commits all modified release files (changelog, package.json, package-lock.json — **excluding `dist/`**) and sets the appropriate git tag:
```bash
crunes run release git
```

*Publish CI triggers automatically on tag push: `git push origin main --tags` (only do it if user asks and confirms that all is good!).*

## Testing Philosophy

- **Test API Contracts:** Test observable behavior and external API schemas, not private internal implementations.
- **Prose Assertions:** Use explicit prose descriptions for distinct behavioral contracts (edge cases, parameter limits).
- **Format Snapshots:** Use Vitest snapshots to guard formatting structures (scaffold trees, CLI printable lists).
- **Avoid Trivial Wrappers:** Do not write unit tests for single-line wrappers with no logical branching; they are covered by integration tests.
