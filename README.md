# @darkrymit/crunes-cli

> Fast sandboxed scripting, isolated workspace execution, and dynamic context-ingestion framework.

Crunes allows developers and AI coding agents to write and run secure, sandboxed scripts (`runes`) directly inside a project workspace. Runes execute within isolated V8 environments (`isolated-vm`), utilizing a granular capability-based permission model to interact with the filesystem, databases, and network APIs safely.

---

## Key Features

* **V8 Sandbox Isolation:** Runes are evaluated inside secure `isolated-vm` sandboxes with zero direct access to Node.js builtins.
* **Capability-Based Security:** Fine-grained whitelist and blacklist rules (e.g. `fs.read:src/**`, `http.fetch:GET::https://api.github.com/*`) configured at the project level.
* **Premium Developer Experience:** Modern modular scripting (`import { fs, section } from '@utils'`) with native TypeScript types and autocompletion.
* **Interactive Tooling:** Shell sessions, background daemon jobs, built-in SQLite/JSON/YAML parsers, custom templates, and loopback HTTP/WebSocket servers with path-param routing.
* **AI-First Design:** Outputs cleanly formatted Markdown structures optimised for AI context window ingestion and pipe/CLI pipelines.

---

## Installation

Install globally via `npm`:

```bash
npm install -g @darkrymit/crunes-cli
```

*Requires Node.js ≥ 24.*

---

## Quick Start

Initialize a project, scaffold a rune, and execute it:

```bash
cd your-project

# Initialize .crunes/config.json
crunes init

# Scaffold a new rune (.crunes/runes/fetch-status/src/index.rune.js)
crunes create fetch-status

# Run the rune and print its sections
crunes run fetch-status
```

---

## Commands

```bash
# Core Operations
crunes                               # Project overview: runes here and common commands
crunes init                          # Create .crunes/config.json in current project
crunes types                         # Sync editor .d.ts types (.crunes/types/) for @utils and installed @lib/*
crunes create [key]                  # Scaffold a new rune and register it in config (alias: new)
crunes run <key> [args...]           # Run a rune
crunes repl <key> [args...]          # Run a rune in interactive REPL mode
crunes run --time <key>              # Run a rune and say how long it took, start-up included
crunes list                          # List all registered local and plugin runes (alias: ls)

# Permissions (alias: perms)
crunes permissions show [rune]       # Inspect effective allow/deny grants
crunes permissions allow <rune> <g>  # Grant one or more permissions (or --remove to revoke)
crunes permissions deny <rune> <g>   # Deny one or more permissions (or --remove to clear)

# Documentation (comes with crunes, its plugins and libraries)
crunes docs list                     # What there is: recipes, reference, functions
crunes docs search <words>           # Find a function or page by what it does
crunes docs read <references...>     # Pages, outlines and sections, several at once
crunes docs utils [refs...]          # @utils API reference (--format json supported)
crunes docs library [refs...]        # Installed @lib/* API reference (alias: lib)
crunes docs globals [refs...]        # Sandbox web-standard globals
crunes docs exports [refs...]        # Rune lifecycle exports (args, run, repl, ...)
crunes docs rune [key[.command]...]  # How the runes of this project are called

# Run History (kept on this computer)
crunes history list [rune]           # Latest runs in this folder: when, how long, how they ended
crunes history list --all --failed   # Failed runs of every folder; --slow sorts by duration
crunes history show <id>             # One run: the programs, web requests and runes it waited for
crunes history clear                 # Remove all entries

# Background Daemon Jobs
crunes job list                      # Running background jobs of this folder; --all for every folder
crunes job kill <id>                 # Forcefully terminate a running background job
crunes job clear                     # Remove finished jobs and their output; --all for every folder

# Caches
crunes cache list                    # Caches of this project
crunes cache clear [id]              # Remove expired keys from one cache, or from all of them

# Templates, Plugins, Libraries, and Marketplaces
crunes template list                 # List available rune templates
crunes template create <name>        # Scaffold a new rune template
crunes template apply <name>         # Copy a template as a new local rune
crunes plugin install <pkg...>       # Install one or more plugins from a marketplace (alias: i)
crunes plugin list                   # List installed plugins (alias: ls)
crunes library install <pkg...>      # Install one or more @lib/* libraries (alias: lib i)
crunes library list                  # List installed libraries (alias: lib ls)
crunes marketplace add <url>         # Register a marketplace source
```

---

## Editor Types & Autocompletion

Run `crunes types` in any project (Node or non-Node) to sync `.crunes/types/crunes.d.ts` (`@utils`, lifecycle types, `logger`), `.crunes/types/libraries.d.ts` (all installed `@lib/*` libraries), and `.crunes/jsconfig.json`.

Projects that install `@darkrymit/crunes-cli` locally also get TypeScript declarations directly via package exports (`@darkrymit/crunes-cli/types`, `@darkrymit/crunes-cli/test`, and `@darkrymit/crunes-cli/test/register`).

---

## Documentation

The documentation comes with the program, so it always fits the version you have. It knows your project too: pages show your runes' permissions and your config files, and leave out what you turned off.

```bash
crunes docs list                                 # everything on one screen
crunes docs read recipes/first-rune              # from nothing to a tested rune
crunes docs search read a file line by line      # find a function by what it does
crunes docs read fs.stat 'utils/http#' utils/    # one function, an outline and a folder in one call
crunes docs utils fs.stat --format json          # the same as data
```

Plugins and libraries can bring pages of their own. See `crunes docs read reference/knowledge-pages`.

---

## License

MIT © [Tamerlan Hurbanov (DarkRymit)](https://github.com/darkrymit)
