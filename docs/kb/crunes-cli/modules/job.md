---
type: module
title: job
description: Background process tracking as one file per job with no central index, cleaned up by a command and now and then when a job starts, plus the poll-based stdin log that lets a REPL job survive a parent restart.
tags: [module, job, process]
resource: src/job/
---

# job

When a rune spawns a process that outlives the invocation, this module records it. Each job is a small file in the store. There is no index database.

## One file per job

A single `jobs.json` would need read-modify-write on every spawn, and concurrent rune processes spawning simultaneously would contend and could corrupt it. One file per job removes the coordination entirely: each writer touches only its own file.

The cost is that listing means scanning a directory rather than reading one file — cheap, because job records are tiny.

**Finished jobs are removed in two ways.** `crunes job clear` removes them all, in this folder or with `--all` in every known one. And about one job start in a hundred removes those whose output is older than 7 days, here and in folders without a project; other projects look after their own. The age is that of the last output, not of the start, so a daemon that ran for weeks keeps the log that says why it stopped.

`job list` only shows. It once deleted the finished jobs it found, which left piles where nobody listed, and removed logs where somebody only wanted to look. Cleaning up when a process exits would need a daemon or a reliable exit hook, and a SIGKILLed process has neither.

Jobs are filed under a [project identity](/modules/project.md) rather than a path, which keeps directory names short and keeps project locations out of filenames. A job spawned outside any project has no project association, appears in global listings with a placeholder, and is valid.

## Identification by prefix

Job ids are long. Lookup tries an exact match, then a prefix match, and refuses when a prefix matches zero or several. Eight characters is normally unambiguous.

## Logs

**Rune jobs** pass open file descriptors for stdout and stderr straight to the child, which writes to the files with nothing in between.

**Shell jobs** use `pipe` stdio and pump the child's output through Node `WriteStream`s into the log files. This is required rather than preferred: shell jobs run with `detached: false` on Windows, where fd inheritance is not reliable.

Either way, reading a log loads the whole file into memory.

## REPL jobs tail a stdin log

A job started with `{ repl: true }` gets a `stdin.log` beside the output logs. The parent appends lines — JSONL input events for rune jobs, raw text for shell jobs — and the child tails the file with a polling reader, forwarding each line to its own stdin. An `__CRUNES_STDIN_EOF__` sentinel tells the reader to end the child's stdin.

The design survives a parent restart: the child keeps tailing for as long as it lives, and a new parent resumes writing to the same path. A socket or a pipe would die with the parent.

## Gotchas

**A pid alone proves nothing.** Windows hands numbers out again soon: of 1,539 finished jobs on one computer, 46 looked alive. So a process counts as the job only when it started within a minute of the record, and nobody else is signalled, neither by `job kill` nor by the `job.kill` functions of a rune.

- Asking the system takes about a quarter of a second on Windows with `wmic`, and seconds with PowerShell, which stands in where `wmic` is gone. It is asked only for a pid that is in use, once for a whole list, and once per job for a rune that keeps asking `exists`. A kill always asks again.
- A job from before the computer last started needs no question. That rule is not enough by itself: Windows does not count a shutdown with Fast Startup as a new start.
- When the system does not answer, the pid is believed.
- A pid reused within a minute of the job's start still passes, and moving the clock by more than a minute can make a running job look finished on Unix, where only the age of a process is known.

`shell.job.kill` still signals for a job whose own process has ended: on Unix the group can outlive the shell that led it.

**Logs grow without bound.** Nothing truncates, rotates or caps stdout, stderr or `stdin.log` while a job runs. A chatty long-running job consumes disk until its record is deleted.

**`shell.job.kill` kills the process tree.** The stored pid is the shell, and jobs resolve their shell the same way `shell.exec` does — bash on every platform by default, not `cmd.exe` on Windows, unless the job passes `shell: 'cmd'`. On Windows `taskkill /F /T` alone is not enough for bash: it follows Windows parent pids, and a Git Bash program that execs a second script (as `mvnw` does) leaves its child with a dead parent. A REPL bash job therefore records its Git Bash process group in `pgid` beside its logs, and the kill ends that group first. The group id can be reused, so it is trusted only while the job's own process is alive; if that died first, its children stay. `crunes job kill` does the same for shell jobs on Windows. On Unix shell jobs are `detached: true` so the shell leads a process group and the signal goes to `-pid`. Killing only the shell on Unix would orphan the children of a compound command.

**`shell.job.write` is not covered by `shell.job.read`.** They are separate tokens, so driving a job's stdin needs the write grant explicitly.

**The Windows tail timer can outlive a SIGKILL.** The reader's `stop()` runs from the child's `exit` event, which SIGKILL does not always deliver on Windows, so the polling `setTimeout` may keep running until the process ends. Benign, but it holds the child reference until collection.
