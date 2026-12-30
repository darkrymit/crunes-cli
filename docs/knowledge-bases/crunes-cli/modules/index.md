# Modules

One page per top-level directory under src/: its responsibility, the boundary it defends and the state it owns.

## Documents

* [cache](/modules/cache.md) - Named key/value buckets where every entry is its own JSON file, so concurrent runes never contend, with passive expiry that only a clear operation acts on.
* [cli](/modules/cli.md) - The process entry point — the argument list rewritten before Commander sees it, lazy-loaded action handlers, and the global flags that configure output once for the whole process.
* [core](/modules/core.md) - Three-layer config loading, the merge rules that decide what each layer may override, path absolutization per layer, and the circular-call error — deliberately holding no domain logic of its own.
* [docs](/modules/docs.md) - The knowledge that ships with crunes and its packages — pages made from written text and TypeScript declarations at build time, filled in with what is true in the project when they are read, and rune help from live schemas.
* [history](/modules/history.md) - The local record of rune runs as one small file per crunes process, with a line added at the start and one at the end, so runs, called runes, jobs and daemons never wait for each other.
* [job](/modules/job.md) - Background process tracking as one file per job with no central index, cleaned up by a command and now and then when a job starts, plus the poll-based stdin log that lets a REPL job survive a parent restart.
* [marketplace](/modules/marketplace.md) - Marketplace source registration and index caching — four source types classified from the string each time, remote indexes cached until explicitly updated, and identity taken from the index rather than the URL.
* [package](/modules/package.md) - Installing plugins and libraries against two storage layers — a machine-wide registry recording what is installed, consented to and trusted, and per-project maps recording what is enabled here.
* [project](/modules/project.md) - A stable per-project identity that survives renames and moves, plus a global reverse index from identity to directory so cross-project operations need no filesystem scan.
* [rune](/modules/rune.md) - Key resolution, isolate execution, the utils API and permission enforcement — everything between a rune key on the command line and the sections it returns.
* [shared](/modules/shared.md) - The cross-cutting utilities with no domain knowledge — section rendering, the global output sink, and the two matchers whose difference is which values have path-segment boundaries.
* [sqlite](/modules/sqlite.md) - Named SQLite databases found by reading their folders, sharing the cache module's scope and key-hashing rules, with WAL sidecars that deletion must account for.
* [store](/modules/store.md) - The single place every store path is computed, honouring CRUNES_STORE at call time and deciding through getLocalBase whether local state lands beside the project or inside the store.
* [template](/modules/template.md) - Rune scaffolds resolved through a priority chain of project config, shortcut entries and plugins — where creating registers a template and applying turns one into a runnable rune.
* [test](/modules/test.md) - The test harness exported as @darkrymit/crunes-cli/test and /test/register — Node module loader hooks that resolve @utils, @lib/*, @plugin/*, and @project/* so rune tests run directly in Node without booting an isolate.
* [types](/modules/types.md) - Build-time assembly of dist/types/crunes.d.ts from the rune API declarations so editor autocompletion and crunes types stay in sync with crunes docs without redeclaring standard DOM or Node globals.
