---
type: flow
title: crunes run
description: From argv to sections — prefix-only flag parsing, tiered key resolution, isolate setup and the two waves in which output reaches stdout.
tags: [flow, run, isolate]
resource: src/rune/commands/run.js
---

# `crunes run`

One rune key is resolved, the rune executes in its own isolate, and sections reach stdout progressively rather than all at the end.

```mermaid
flowchart TD
    argv([crunes run argv]) --> parse_flags[parse flags from the prefix<br/>stop at first non-flag token]
    parse_flags --> resolve_key[resolve the key]
    resolve_key --> run_isolate[run in isolate]
    run_isolate --> done([done])
```

## Flag parsing stops early

`parseRunArgs` walks argv and halts at the first token that is not a known command flag. Everything from there belongs to the rune, **including tokens that look like flags**.

This is what gives a rune author their own argument space. A rune may declare `--format` without colliding with the command's `--format`, because the command stopped reading before it got there.

One invocation runs one rune. Running several is the shell's job: `crunes run a && crunes run b`.

## Resolution tiers

Tried in order, first match wins:

| Key form | Path taken |
|---|---|
| `project:key` | project config only |
| `plugin:name` | the named plugin, directly |
| bare key with a `plugin` field in config | alias, re-dispatched to that plugin rune |
| bare key with no config entry | every enabled plugin, refusing if two claim it |

The refusal on ambiguity is the load-bearing part — see [rune](/modules/rune.md).

## Isolate setup

```mermaid
flowchart TD
    start([resolved rune entry]) --> effective_perms[compute effective permissions<br/>plugin declarations + project overrides + auto-grants]
    effective_perms --> create_utils[build utils bound to the permission checker]
    create_utils --> new_isolate[create isolate with a memory limit]
    new_isolate --> create_context[create context<br/>inject host require bridge<br/>inject plugin root if a plugin rune]
    create_context --> inject_utils[inject every utils namespace as references]
    inject_utils --> compile[compile the rune module]
    compile --> evaluate[evaluate the module, once]
    evaluate --> args_export{args export?}
    args_export -->|yes| parse_schema[call the builder, parse args against the schema]
    args_export -->|no| raw_positionals[collect positionals as strings]
    parse_schema --> call_run[call run with parsed args]
    raw_positionals --> call_run
    call_run --> collect[collect sections]
    collect --> teardown([dispose isolate])
```

Permissions are computed **before** the isolate exists, and the checker is bound into the utils object as it is built. There is no moment at which a capability is reachable without its check, because the unchecked function is never placed on the bridge.

**The time limit surrounds all of it.** With `run.timeout` set, everything counts, waiting included; when it passes, the isolate is disposed, the commands and child runes it was waiting for are stopped, and the exit status is 124. Without one, a rune may wait for as long as it needs, and only computing for 30 seconds without a pause is stopped. V8's own timeout is not used: it ends with the first `await`, so a loop after one would never be stopped.

**After a rune was stopped while computing, crunes must not call `process.exit()`.** `isolate.dispose()` returns before the isolate's own thread has ended, and exiting shuts V8 down under it: Node crashes, or hangs waiting for the thread. `exitAfterRune` then sets the status and lets Node finish, which waits for that thread because it holds the event loop open. Tab completion keeps the same rule: when it gives up on an `args()`, a signal stops that isolate first. In every other case it exits as soon as the output is written, so a request nobody waits for any more does not delay the end.

The isolate is disposed immediately after. Nothing is pooled or reused, so no state can leak between invocations — see [the isolate boundary](/patterns/sandbox-isolation.md).

## Output arrives in two waves

**During execution**, `onEvent` fires as the rune emits, so a long-running rune produces output while it works rather than at the end.

**After execution**, a flush emits anything the rune returned but never emitted progressively.

A rune therefore has two ways to produce a section and need not choose deliberately: emitting streams it, returning it flushes it, and returning a section that was already emitted does not print it again. That is decided by the whole section, so a rune may emit `status` while it works and return another `status` at the end; both are printed.

The section filter (`run -s name <key>`) applies to this output after the rune finishes, never inside the isolate.

**A section is checked where the rune hands it over** — created, emitted or returned — so a wrong shape is an error in every format. Checking only while rendering let JSON output pass what text output could not print.

## Text output is only the content

In text format sections print their content, with a heading only when the rune sets `title`. Log lines go to standard error unlabelled. With `--format json` or `jsonl`, and in jobs and rune-to-rune calls, sections and logs are structured data instead.

A script rune in text format goes further: crunes captures nothing, and the script's streams and exit code are the caller's own. The deciding flag is computed once in the run command and passed down as `direct`.

## The JSONL format is also a wire protocol

`--format jsonl` is not only for humans piping output. It is also what `rune.exec` returns when one rune calls another, whether that ran inside this process or as a child, so the same path serves interactive streaming and inter-rune communication.

A called rune has the same 30-second limit on computing as one run directly. Its caller cannot stand in for it: a caller that waits is not computing, so its own limit never passes. Jobs and spawned runes receive `CRUNES_NO_TIMEOUT=1`, which lifts that limit, because they are meant to run on. A `timeout` a rune declares itself always applies.
