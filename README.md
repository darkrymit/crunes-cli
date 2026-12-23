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
crunes init                          # Create .crunes/config.json in current project
crunes create [key]                  # Scaffold a new rune and register it in config
crunes run <key> [args...]           # Run a rune
crunes repl <key> [args...]          # Run a rune in interactive REPL mode
crunes run --time <key>              # Run a rune and say how long it took, start-up included
crunes list                          # List all registered local and plugin runes

# Interactive Documentation (Dynamic CLI Help)
crunes docs intro                    # Compile workspace and ecosystem handbook
crunes docs rune <key...>            # Show arguments schema, help, and usages
crunes docs utils [namespaces...]    # Show detailed signatures for the @utils API

# Run History (kept on this computer)
crunes history [rune]                # Latest runs in this folder: when, how long, how they ended
crunes history --all --failed        # Failed runs of every folder; --slow sorts by duration
crunes history show <id>             # One run: the programs, web requests and runes it waited for
crunes history clear                 # Remove all entries

# Background Daemon Jobs
crunes job list                      # Running background jobs of this folder; --all for every folder
crunes job kill <id>                 # Forcefully terminate a running background job
crunes job clear                     # Remove finished jobs and their output; --all for every folder

# Caches
crunes cache list                    # Caches of this project
crunes cache clear [id]              # Remove expired keys from one cache, or from all of them

# Templates, Plugins, and Markets
crunes template list                 # List available rune templates
crunes template create <name>        # Scaffold a new rune template
crunes template apply <name>         # Copy a template as a new local rune
crunes plugin install <pkg>          # Install a secure plugin from marketplace
crunes plugin list                   # List active marketplace plugins
crunes marketplace add <url>         # Register a marketplace source
```

---

## Ecosystem Documentation

Crunes features a fully dynamic documentation engine built directly into the CLI. Rather than keeping static, outdated markdown guides, you can compile up-to-date workspace handbooks containing precise types, active schemas, and active permissions:

### 1. Compile the Ecosystem Handbook
Generates a comprehensive document covering anatomy, CLI conventions, configuration, API reference, and sandbox utilities:
```bash
crunes docs intro
crunes docs intro --out INTRO.md
```

### 2. Query `@utils` Sandbox API Signatures
Read function parameters, return values, fields, and permission restrictions dynamically compiled from TypeScript declarations:
```bash
crunes docs utils fs sqlite
```

### 3. Check Custom Rune Schemas
Read custom arguments, positional parameters, and examples for any of your local or plugin-registered runes:
```bash
crunes docs rune fetch-status
```

---

## License

MIT © [Tamerlan Hurbanov (DarkRymit)](https://github.com/darkrymit)
