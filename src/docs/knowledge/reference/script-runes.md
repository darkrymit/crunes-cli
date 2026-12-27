---
type: reference
title: Script runes
description: "Runes that are Node, Python or bash scripts, or programs: how they start, get arguments and end."
---
# Script runes

A rune can also be a Node, Python or bash script, or a program on `PATH`. Its `run` block names the script instead of a `*.rune.js` module — `crunes add <key> <command>` writes one:
```json
{
  "runes": {
    "coverage": { "description": "Coverage per module", "run": "tools/coverage.py", "args": ".crunes/runes/coverage.args.rune.js" },
    "log":      { "description": "Recent commits", "run": { "command": "git", "argv": ["log", "--oneline", "-n", "20"] } },
    "api":      { "run": { "command": ".crunes/runes/api/src/index.rune.js", "permissions": { "allow": ["fs.read:src/**"] } } }
  }
}
```
- **`run.command`** is resolved like a shell resolves a command: a value with a path separator, a leading `.`, or an absolute path is a file relative to the config layer; a bare name is a program on `PATH`. A file name selects the runtime: `*.rune.js` runs in the isolate, `.js`/`.mjs`/`.cjs` with Node, `.py` with Python (`CRUNES_PYTHON`, the active virtualenv, a project `.venv/` or `venv/`, then `python3`/`python`), `.sh` with bash; anything else is executed directly. `run.argv` is placed before the caller's arguments.
- **Script runes run natively, with full access** — `run.permissions` is only accepted for a `*.rune.js` module. `crunes list` marks them `native`; `crunes doctor` reports the interpreter each one resolves to.
- **A plugin may ship script runes too**, with the same `run` and `args` blocks in its `.crunes-package/manifest.json`. Installing the plugin does not make them runnable: they are refused until you review and trust them, when you install the plugin or with `crunes plugin trust <plugin>`. Trust covers the folder each script is in, so an update that changes a file there needs trusting again. Every run of a plugin script says on standard error that it runs natively; the script receives `CRUNES_PLUGIN_ROOT` beside the usual variables.
- **`args`** documents and parses a script's arguments: crunes answers `--help`, `crunes docs rune` shows the schema, and the script receives the parsed result as JSON in `CRUNES_ARGS` alongside the raw arguments. It is a JSON schema — written inline, or in a `.json` file — or a `*.rune.js` module whose `args(builder)` export builds one. In a JSON schema, an option takes `default`, `required` and `choices`, a positional takes `choices`, and either takes `type` (`string`, `number` or `integer`; values are strings unless declared otherwise); crunes refuses a call that is missing a required argument, uses a value outside its choices, or is not of the declared type, before the script starts. Without an `args` block, arguments pass through unchanged.
- **`run.timeout`** — seconds a rune may run. A script still running is stopped (SIGTERM, then SIGKILL five seconds later, with the processes it started) and ends with status 124 when run on its own, or fails the rune when captured; for an isolate module everything counts, waiting included, and it ends with status 124. Without a timeout, a script may run as long as it needs, and so may an isolate module, except that one computing for 30 seconds without a pause is stopped.
- **`run.pass: "mapped"`** makes the schema the rune's whole surface: a call with an option or argument the schema does not declare is refused, and the parsed call is rewritten into the program's own arguments instead of being passed raw. Each positional, option or command may declare `to` — the program tokens it becomes, with `{value}` for its value, e.g. `{ "flags": "--limit <n>", "type": "integer", "to": ["-n", "{value}"] }`; without `to`, an option is passed as its own flag. The order is `run.argv`, the matched command path, the options as declared, then the positionals.
```json
"args": {
  "positionals": [{ "spec": "<module>", "description": "Module to report on", "choices": ["auth", "billing"] }],
  "options": [{ "flags": "--min <percent>", "description": "Fail below this", "default": "0" }]
}
```
- **`run.output: "sections"`** lets a script print named sections: each standard-output line shaped like a `--format jsonl` section event — `{"type":"section","section":{"name":"summary","data":{"type":"markdown","content":"…"}}}` — becomes a section as soon as it is printed, filterable with `-s`; any other line is plain text.
- **`crunes create --lang python|bash|node <key>`** scaffolds a script rune; `crunes add <key> <command>` registers one that already exists.
- **Run on its own, a script rune gets the caller's terminal and standard streams and returns its own exit code.** Under `--format json`, `--format jsonl`, or `rune.exec`, its standard output is captured as an `output` section and a non-zero exit fails it. Every script also receives `CRUNES_PROJECT_ROOT`, `CRUNES_RUNE_KEY`, `CRUNES_LIFECYCLE`, and `CRUNES_VARS` — the rune's configured `vars` as a JSON object.

## More about programs

- Node scripts use the Node that crunes runs with. Bash is `CRUNES_BASH`, Git Bash on Windows, then the `bash` of the system.
- A bare name such as `eslint` is looked for in the project's `node_modules/.bin`, `.venv/` or `venv/`, then on `PATH`; for global and plugin runes only on `PATH`. On Windows that includes `.cmd` files, and `./mvnw` starts `mvnw.cmd`. `crunes` is the running one, so a rune can start another: `{ "command": "crunes", "argv": ["run", "<key>"] }`.
- `cwd` and `env` in the `run` block set the folder and variables.
- **Several programs in one rune:** a command in the inline `args` may have its own `run`. When all have one, the rune needs none.
- **One after the other:** `"run": [{ … }, { … }]` stops at the first that fails and takes no options. For conditions, pipes or cleaning up after a failure, write a script.
- With `"pass": "mapped"` and commands, options declared for the rune go before the command and those of a command after it. A call without a command lists them and ends with status 2.
