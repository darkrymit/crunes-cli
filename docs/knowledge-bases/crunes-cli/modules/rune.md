---
type: module
title: rune
description: Key resolution, isolate execution, the utils API and permission enforcement — everything between a rune key on the command line and the sections it returns.
tags: [module, rune, sandbox, permissions]
resource: src/rune/
---

# rune

The largest module, and the one every other exists to serve. It resolves a key, computes the effective permission set, builds an isolate, evaluates the rune, and collects what it returns.

**Submodules:** `isolation/` (isolate lifecycle and the utils bridge), `api/` (the host-side implementation of every `@utils` namespace), `permissions/` (effective-set computation and per-call checkers), `commands/` (`run`, `repl`, `list`, `create`).

## Key resolution

Three tiers, first match wins:

| Form | Behaviour |
|---|---|
| `project:key` | project config only, plugin lookup skipped entirely |
| `plugin:name` | resolved directly against the global registry |
| `key` | project config first, then every enabled plugin |

A bare key matching runes in two enabled plugins **throws and lists the qualified forms** rather than picking one. Silent shadowing would make it impossible to say which code actually ran, which matters more here than convenience because one of the candidates may be a stranger's.

A config entry carrying a `plugin` field instead of a `run` block is an alias: it re-dispatches to that plugin rune, optionally overriding its permissions and variables at the alias.

## Permissions

Effective permissions are the merge of plugin declarations, project overrides and auto-grants, flattened into allow and deny sets. The model itself is [a shared concept](knowledge-base:crunes/concepts/permission.md); what this module owns is how the set is computed and checked.

**Patterns are expanded into sibling forms at checker build time.** For `fs.*`, `cache.*` and `sqlite.*`, one written pattern becomes every equivalent spelling — relative, bare, absolute, `@project/`-prefixed, virtual-token — so a runtime value matches regardless of which form the rune author passed. Raw values then go straight to `checkPermission` with no normalisation at the call site, which is what keeps every call cheap and every check identical.

The expansion has one deliberate exception: a `./**` pattern does not emit its bare `**` sibling, because `./**` means *within the project* and `**` means *anywhere including absolute paths*, and collapsing the two would silently widen every repo-scoped grant.

**A plain `allow` or `deny` replaces the list beneath it; `allow+` and `deny+` extend it.** Replacement is what lets a project restrict a plugin rather than only extend it. A list a layer does not mention is inherited, so setting `allow` alone leaves every inherited `deny` in force.

**Plugin runes get `fs.read:@plugin/**` automatically** and nothing else. A plugin rune reading a project path without declaring it does not error usefully — the read simply returns nothing, which is the subtlest failure in this module.

## Web standards inside the isolate

A V8 isolate has the JavaScript language and nothing else; `URL`, `fetch` and the rest are crunes's own, in `isolation/web-*.js`. What they must do is a [shared concept](knowledge-base:crunes/concepts/sandbox.md).

**The hard parts are borrowed from Node across the boundary**: parsing addresses, decoding text, cloning, compression, cryptography. Rewriting them would add code to every sandbox and mistakes to every rune. A call across costs some 60 µs, so what is short and frequent, such as ordinary UTF-8 text and query strings, is done inside.

**The tests run the same code in the isolate and in Node** (`sameAsNode`) and expect the same result, rather than one written down by hand.

**The body of a response is pulled, not pushed.** The host reads at most 1 MB ahead of the rune. A small answer nobody reads is thereby done with, and a large one makes the server wait instead of filling the memory.

## Child processes, not in-process calls

A called rune always has its own isolate and its own permission context. `rune.exec` of a sandboxed rune runs it inside the same crunes, because starting another one took about ten times as long as a small rune itself; its result is exactly what `crunes run --format jsonl` would have given. Everything that needs standard streams of its own starts a child crunes: a script rune, `repl`, `stdin`, `rune.spawn` and `rune.job.start`. What is given up is the process boundary: a called rune that crashes Node itself takes its caller with it.

Without `repl: true` the child is `crunes run <key>` and needs `rune.run:<key>`; with it the child is `crunes repl <key>` and needs `rune.repl:<key>`. The two are distinct grants because a session is a materially larger thing to hand out than a single call.

### Runes that call themselves

**A rune may call itself; a chain of runes that all wait may only be so long.** Recursion over a tree is a fair use, so a repeated key is not an error. What is refused is depth: a level that starts a process of its own costs about 70 MB, and an endless chain would take the machine down.

**The chain travels as `[process id, key]` pairs**, handed over directly inside one process and in `CRUNES_CALL_CHAIN` to every process a rune starts. It is checked in one place, where a rune starts, so `rune.exec`, `rune.spawn`, a script and a `crunes run` in a shell command all count.

**Only callers that still run are counted.** A daemon that starts its successor and ends has nobody waiting for it, so it may do so forever. A job starts a new chain for the same reason. The limit therefore bounds how many runes wait at once, not how often a rune starts itself; `rune.job.start` is a grant of its own.

**It bounds depth, not breadth.** A rune that calls itself twice at each level still multiplies until the limit is reached. A `timeout` is what bounds that.

## Native handlers

A `run` block whose command is not a `*.rune.js` module never touches the isolate: `rune/native/` resolves the runtime from the file name, finds the interpreter, and spawns it. In text format it is given the caller's streams and its exit code becomes crunes's; in the JSON formats its standard output is captured. Six things in that path are not obvious from the code:

**A timed-out script is stopped with its children, parent first.** A script's children hold its output pipe open, so stopping the script alone leaves crunes waiting on them. The children are listed before the script is signalled — once it ends they are no longer listed under it — and the script goes first so it cannot run its next line after a child it was waiting on dies.

**A sections script's log lines go through `onEvent` in the JSON formats.** Writing them to standard error directly works in text format and silently drops them from JSONL, where every line a rune produces must be an event.

**Mapped arguments are checked against the raw tokens, not the parsed object.** The parser accepts any `--flag` it is given, so whether a call stayed on the schema's surface can only be read from what was typed. A short-flag cluster is read up to the first flag that takes a value.

**Only runes of a project find its own tools.** `node_modules/.bin` and a virtual environment come before `PATH` for a rune of the project or local layer. A rune of the global config runs in any folder, and one that asks for `git` must not get a `git` that a downloaded project brought along. Plugin runes use `PATH` alone for the same reason.

**Batch files get quotes doubled, not escaped.** `cmd.exe` does not know `\"`: it takes the argument to end there and runs what follows a `&` or `|`. It also reads the arguments a second time where the batch file passes on `%*`. With `""` the text stays inside quotes at each reading. This is how Rust's standard library does it. A line break cannot be passed at all and is refused.

**A list of programs takes no arguments at all.** Nothing says which of them an option is for, so the config is refused when options are declared for a list or for a command above it, and the rune is given an empty schema, which refuses the rest when it is called. Each program is noted in the run history like a command a sandboxed rune runs.

## Decisions folded here

**The section filter runs after execution, not inside the isolate.** `run -s name <key>` matches against returned section names once the rune has finished. A rune may still filter internally for performance, but the full result is computed when it does not, so the filter can never change what a rune would have produced.

**`$__hostRequire` is deleted after evaluation, not before.** The built-in modules need it while they resolve each other during evaluation; rune code that runs later must not have it. Removing it earlier breaks the builtins, leaving it is a sandbox escape. See [the isolate boundary](/patterns/sandbox-isolation.md).

**Results are normalised to an array.** `null` becomes `[]`, a single object becomes `[obj]`, arrays pass through — so every downstream renderer handles one shape.

## Gotchas

**Grants live in the block they apply to.** `run.permissions` and `repl.permissions` are flat `{ allow, deny }` lists; `scopedPermissions` (`core/rune-entry.js`) reshapes them into the mode-keyed form the permission engine and plugin consent still read. An entry-level `permissions` is refused at config load, with a prompt to declare a `run` block.

**`repl` does not inherit from `run`.** A rune doing the same work in both modes declares the grant twice.

**Shell grants are per command position.** `git log | head -20` needs two grants, redirects need `fs.*` grants, and unscannable constructs are refused outright with no grant that overrides it. `crunes shell explain '<cmd>'` is the intended first move on a denial — the full rule is in [the permission concept](knowledge-base:crunes/concepts/permission.md).

**A denial names the grant and where to put it.** `run` and `repl` append the config entry that resolves it, scoped to the lifecycle actually invoked. Before that existed, the error gave an exact token and no indication of which file, rune entry or lifecycle block it belonged in, which was a dead end for anyone who did not already know the config shape.

**`fs.glob` grants are matched by equality, not as globs.** This is the costliest trap in the permission system and has [its own page](/gotchas/glob-grants-match-exactly.md).

**The two matchers are not interchangeable.** `isGlobMatch` stops `*` at `/` and is correct for paths and URLs; `isWildcardMatch` lets `*` cross slashes, spaces and commas and is correct for shell commands, rune keys, env names and store names. Using the path matcher on a shell command silently refuses every command containing a slash. See [shared](/modules/shared.md).

**Help lives on `rune`, and there is no `help` namespace.** `rune.helpText(path?)` and `rune.helpSection(path?)` render the command index with no argument, or one subcommand when passed `args.$command`. An unresolvable path throws. The older `help.text()` / `help.section()` import no longer exists.

## Authoring reference

The lifecycle exports a rune may declare — `args`, `run`, `repl`, `argsRepl`, `inputRepl`, `bannerRepl`, `commandsRepl`, `completeInputRepl`, `disposeRepl` — are documented by the CLI itself and are deliberately not restated here:

```
crunes docs exports              # each export
crunes docs exports run          # one of them
crunes docs list utils/          # every @utils namespace
```

Those pages are generated from the TypeScript declarations, so they describe the installed version. A copy here would describe whichever version it was written against — the same reasoning as [skills state no API surface](knowledge-base:crunes/decisions/skills-state-no-api.md).
