---
type: module
title: history
description: The local record of rune runs as one small file per crunes process, with a line added at the start and one at the end, so runs, called runes, jobs and daemons never wait for each other.
tags: [module, history, storage]
resource: src/history/
---

# history

Answers what ran lately, what was slow and what failed, for `crunes history list`. Nothing leaves the computer.

## One file per process, two lines

A process writes its own file, `<store>/history/<when>~<process id>~<folder>.jsonl`, and nobody else's. The first line is written before the rune starts, the second when the process exits and repeats the first with the duration, the exit status and the calls. **The last whole line counts.** An entry with only the first belongs to a run that still goes on, if its process is alive, or that was killed.

The end comes from Node's `exit` event, so every way a run can end reaches it except being killed or interrupted with Ctrl+C.

Why it is files, and flat, is in [Run history as one file per run](/decisions/run-history-files.md).

## What a run waited for

A slow rune is nearly always waiting for a program it started, so an entry lists under `calls` what the run waited for, in the order it began:

| Kind | Kept | Not kept |
|---|---|---|
| `run`, a command through `shell.exec` | the names of its programs, exit status | arguments, folder, output |
| `http`, a web request | the host, status | path, query, headers, body |
| `rune`, a rune called with `rune.exec` | its key, exit status, error code | arguments, output |

Each has `from`, the milliseconds since the run began, and `ms`; what a called rune waited for has `in`, the position of that rune in the list. Both are needed: calls often go on side by side, and their times then add up to more than the run.

**A call is noted when it begins.** When a time limit passes, what the rune still waits for is marked `CUT_OFF` before it is killed, which shows what the rune was stuck on. Its exit status would not: on Windows a killed program reports 1, as if it had failed by itself.

The first thousand are kept in detail and the rest only counted, because a daemon may make calls for days. File access is one total for the run, `files`, with the time during which at least one was going on. Everything else a rune can do was measured to take next to nothing.

Not seen: programs a script rune starts itself, and those started with `shell.spawn` or `rune.spawn`.

## What a called rune leaves

Beside its line in the caller's entry, one that needs a process of its own, such as a script, also has its own entry with `parent`, which lists hide unless its name is asked for. A background job waits for nobody and is listed by itself, with `job`.

## What is never kept

Entries are built from a fixed list of facts. Values, what was typed as text, file names, messages and output are not in it, and of a denied permission only the kind is, such as `fs.write`. A name that is no rune leaves nothing, because anything might have been typed there.

**The commands and options a rune declares are kept, in `use`, without their values**: `search --deep` of `search "some text" --deep`. They are words from the rune's own schema, so nothing personal can be among them, and without them two runs of one rune that differ ten times in duration look the same. An option the rune does not know is not kept.

**A new fact is a new field.** Readers ignore what they do not know. A field is never renamed or given another meaning.

## Upkeep

One run in a hundred removes entries older than 30 days: finding them means listing all, which is too much for every run. A history that cannot be written is left alone without a word, because a run must not fail over its record.

The switch is `settings.history` in the global config. It is read directly from that file, so `CRUNES_NO_GLOBAL` does not turn recording back on, and a project cannot set it. `CRUNES_HISTORY` wins over it.
