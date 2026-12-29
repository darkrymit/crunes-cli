# cli

Entry point and program assembly for the crunes CLI. Full docs: `docs/knowledge-bases/crunes-cli/modules/cli.md`

## Files

- **cli.js** — Process bootstrap: global error handlers, and the rewrite of the argument list in `argv.js`. Imports `buildProgram` and calls `.parseAsync(process.argv)`.
- **program.js** — `buildProgram()` — builds and returns the complete Commander.js CLI program with all subcommands and option groups registered via dynamic imports.
- **commands/version.js** — `handler({ check, plain })` — prints the installed version and optionally checks for npm updates (result cached with TTL).
- **commands/doctor.js** — `handler({ projectRoot })` — verifies environment health: Node.js version, crunes in PATH, and project config validity.
- **commands/completions.js** — `resolveCompletions(tokens, program, opts)` — resolves shell completion candidates from CLI tokens. After a rune's key it asks the rune's `args()`, through `resolveRuneDocs`. Handlers: `wordsHandler` for zsh and fish, `powershellHandler`, `bashHandler`; they end the process. `installHandler(shell, opts)` — appends a completion hook to the shell profile idempotently.

## Related Modules

- `rune` — Provides `run`, `list`, `create`, `check` command handlers.
- `plugin` — Provides `crunes plugin *` command handlers.
- `marketplace` — Provides `crunes marketplace *` command handlers.
- `template` — Provides `crunes template *` command handlers.
- `cache` — Provides `crunes cache *` command handlers.
- `sqlite` — Provides `crunes sqlite *` command handlers.
- `docs` — Provides `crunes docs *` command handlers.
- `shared` — `configure()` is called in the `preAction` hook to apply `--plain` / `--verbose`.
