---
type: recipe
title: Find out why a run failed
description: "What the exit status and the error object say, and how to look at earlier runs."
knowledge_base_template: mustache
---
# Find out why a run failed

{{{#failed.length}}}
## Latest failures

{{{#failed}}}
- {{{when}}}, `{{{rune}}}`: {{{result}}}. More: `crunes history show {{{id}}}`
{{{/failed}}}

{{{/failed.length}}}
## Exit status

| Status | Meaning |
|---|---|
| 0 | Success |
| 1 | The rune failed or there is no such rune, it found a problem, or `-s` fits none of its sections |
| 2 | Wrong call: an unknown option, command or format, or something a script rune requires is missing |
| 77 | A permission is missing. See [blocked](/recipes/blocked.md) |
| 124 | Its time limit passed |

A script rune passes its own status on.

## Errors for programs

With `--format json` a failure is an object: `type` is `error`, `code` says what kind, `message` what happened, and `hint` the command that fixes it, when there is one. `crunes run` gives these codes: `RUN_FAILED`, `PERMISSION_DENIED`, `TIMEOUT`, `CALL_DEPTH`, `NO_SECTION`, `UNKNOWN_RUNE`, `CONFIG_ERROR` and `USAGE_ERROR`. Text output has nothing to parse.

A `problems` section with errors ends with status 1 and has no error object: the check worked and found something.

## Look back

```bash
crunes history list --failed
crunes history list --slow --all
```

`crunes history show <id>` shows one run and what it waited for: programs, web requests and other runes.

## When it is unclear

- `crunes --verbose run <key>` shows where an error came from.
- `crunes doctor` checks the config and finds the programs that runes need.
- `crunes docs rune <key>` shows how a rune is called. It does not call `run`; only code outside the functions of the file is carried out.
- `crunes run --time <key>` says how long it took.
