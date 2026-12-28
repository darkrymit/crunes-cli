---
type: reference
title: Config files
description: "The fields of .crunes/config.json, its three layers, and working without a project."
---
# Config files

Configuration properties in `.crunes/config.json` control permissions, default variables, mappings, and plugin registration.

`crunes init` also scaffolds a `.crunes/.gitignore` covering local-only files (`config.local.json`, `project.local.json`) and generated directories (`logs/`, `types/`, `caches/`, `sqlite/`, `jobs/`) — only `config.json` and your rune `.rune.js` files need to be committed. Run `crunes types` to sync `.crunes/types/` (`@utils`, lifecycle types, and installed `@lib/*` libraries) and `.crunes/jsconfig.json` for editor autocompletion.

## Config File Fields Reference

- **`name`**: Optional label for the project; without it crunes uses the folder name.
- **`runes`**: Definition of project-registered runes, keyed by rune key (or the fully-qualified `"marketplace@plugin:runeKey"` string for a plugin-rune override — never a bare plugin name). Each entry declares a `run` block (and optionally `args` — see [script runes](/reference/script-runes.md) — and `repl`), `name`, `description` and `vars` (key-value settings read via `utils.vars.read(key)`); or `plugin` (an alias to a specific plugin rune, see [runes of plugins](/reference/plugin-runes.md)). Grants live inside the `run` and `repl` blocks as `{ "allow": [...], "deny": [...] }`; a plugin alias or `marketplace@plugin:rune` override may carry blocks with only `permissions`, and `timeout` in `repl`: the seconds one REPL input may run.
- **`plugins`**: Map of plugin key to a boolean, e.g. `{"my-market@my-plugin": true}`. `false` is meaningful: it turns a plugin off in this layer even though a lower layer enabled it.
- **`libraries`**: The same for libraries, whose functions runes import as `@lib/<name>`.
- **`settings`**: Of crunes itself, and only in the global config: `history: false` stops recording runs; `lockPermissions: true` (or `CRUNES_LOCK_PERMISSIONS=1`) blocks `crunes permissions allow|deny` and `config set|unset` on permission keys so agents cannot grant themselves permissions.
- **`templates`**: Definition of registered templates, keyed by template name, merged across layers exactly like `runes`. An entry's `path` names a folder with exactly one `src/index.*` entry, a `*.rune.js` module or a script; `crunes template apply` copies the folder whole. A script template is printed first and applied only once confirmed in a terminal or with `-y`. `crunes template create --lang python|bash|node` scaffolds one.

## Config Layers

Configuration merges across three layers, lowest to highest — later layers win per key:
```
1. ~/.crunes/config.json          (global — personal, machine-wide)
2. <project>/.crunes/config.json
3. <project>/.crunes/config.local.json
```
`~/.crunes` **is** the global config directory, so global paths carry no `.crunes/` segment: a global rune's module is written `runes/<key>/src/index.rune.js` and lives at `~/.crunes/runes/<key>/src/index.rune.js`. Each layer resolves its own files before merging, so a project can override one field of a global rune and still load the global file:
```json
// ~/.crunes/config.json
{ "runes": { "serve": { "run": "runes/serve/src/index.rune.js", "vars": { "port": 3000 } } } }

// <project>/.crunes/config.json — same rune, different port
{ "runes": { "serve": { "vars": { "port": 4000 } } } }
```
Because `plugins` is a boolean map, a project can also opt out of a globally-enabled plugin — `crunes plugin disable <name>` writes `{"my-market@my-plugin": false}` into the project config, leaving the global enable intact.

`CRUNES_NO_GLOBAL=1` skips the global layer entirely. Set it in CI so a developer's personal config can never alter project behavior.

## Rootless Mode

In a directory with no `.crunes/config.json`, crunes runs **rootless**: the global layer alone applies, and every piece of local state — caches, SQLite databases, job logs, `node_modules` — is redirected into the store under `~/.crunes/rootless/<hash-of-cwd>/`. **Nothing is written outside the store.** Running a global rune inside an Obsidian vault or any other directory leaves that directory byte-identical.

`@project/` and permission paths still resolve against the current working directory, which is what makes a generic "serve this directory" rune work from anywhere. **This is also the security property to understand:** a permission granted once in the global config applies in every directory you invoke that rune from. Scope global-rune permissions deliberately.

Running `crunes init` in such a directory turns it into a project — the layer simply appears.

## Global Commands

`-g` / `--global` targets the global config instead of the project:
```bash
crunes init -g                       # create ~/.crunes/config.json
crunes create -g serve               # write ~/.crunes/runes/serve/src/index.rune.js and register it
crunes plugin install -g mkt@plug    # install and enable everywhere
crunes plugin enable  -g plug
crunes plugin disable    plug        # opt this project out of a global enable
crunes plugin disable -g plug        # turn it off everywhere
crunes template create -g base       # ~/.crunes/templates/base/
crunes list -g                       # global entries only; bare `list` shows the merged set with a Layer column
```
