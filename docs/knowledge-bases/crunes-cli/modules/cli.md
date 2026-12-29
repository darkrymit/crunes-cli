---
type: module
title: cli
description: The process entry point — the argument list rewritten before Commander sees it, lazy-loaded action handlers, and the global flags that configure output once for the whole process.
tags: [module, cli, commander, bootstrap]
resource: src/cli/
---

# cli

The entry point. `cli.js` rewrites the argument list and installs the global error handlers, and `program.js` registers every command with a lazily-imported handler.

**Submodules:** `commands/` — `version`, `doctor`, `completions`, `home`.

## `-v` depends on where it stands

Commander binds `-v` to `--version` automatically, which is not what someone typing `crunes run -v` means. So `-v` is read as `--verbose` — but **only after a subcommand and before the rune key**. After the key it belongs to the rune, like every other flag.

The consequence is exactly the behaviour wanted at both ends: `crunes -v` prints the version, `crunes run -v` is verbose.

## Global flags apply once

`--plain`, `--verbose`, `--cwd` and `--ccd` are global. A `preAction` hook calls `configureOutput({ plain, verbose, json })` once before any command runs — the single point where colour and verbosity take effect across the whole process, so no module threads them through.

`--cwd` and `--ccd` are independent. `--cwd` moves the project root used to load config and resolve local runes; `--ccd` moves only the config directory, which is what makes a monorepo layout possible where one shared config sits above packages that are each their own root.

They may stand anywhere before the rune key, or anywhere on a command that takes none: `hoistGlobalFlags` moves them to the front before Commander parses, because Commander accepts a root option only before the subcommand. From the rune key on, nothing is moved.

## The rules for runes hold here too

What we ask of authors, crunes does itself, and `e2e/own-rules.e2e.test.js` walks through all commands to check it, new ones included:

- A group without its command prints help on standard output and ends with status 0. It does nothing else, so reading the history is `history list`.
- A mistyped command or option is named, with what was meant, and ends with status 2.
- A command with `--format json` gives data also when there is nothing, and a failure as the same object `crunes run` gives.
- Every failure starts with the same sign. `fail()` in `shared/output.js` is the one way to end with one.

## Decisions folded here

**Every action handler is a lazy `await import(...)`.** Startup does not pay for the module graph of commands it is not running, which matters because the CLI is invoked repeatedly in loops by agents and scripts.

The trade is real: a syntax error or circular import inside a handler module is **not** caught when arguments are parsed. It surfaces at the moment someone runs that specific command, which can be long after the mistake was introduced. This favours perceived startup speed over early detection, deliberately.

## Gotchas

**`projectRoot()` reads the option at call time.** It does not cache. If the working directory changes between option parsing and the call, the handler sees the new one. Rare in normal use, reachable in tests.

**Tab runs code of the project.** After a rune's key, completion asks its `args()` with the permissions the rune has, as `docs rune` does. An answer saved from an earlier run would be faster, and wrong as soon as `args()` looks at `env`, a file or an import. So pressing Tab in a downloaded project can start what its config allows. After two seconds, or on an error, Tab offers nothing, and nothing `args()` logs reaches the terminal.

**`completions install` can duplicate.** It checks for its exact hook line before appending to a shell profile. A line that was manually reformatted no longer matches, so a second install appends a second copy.

**The command surface is generated, not listed here.** `crunes --help` and `crunes <group> --help` are the authority for which commands and subcommands exist. A count written into a document is the copy that goes wrong — the note claiming the `docs` group had ten subcommands while listing twelve was wrong for months, which is why [the layout spec](knowledge-base:crunes/specs/knowledge-base.md) forbids stating a total a tool can count.
