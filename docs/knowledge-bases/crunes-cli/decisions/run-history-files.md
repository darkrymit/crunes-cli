---
type: decision
title: Run history as one file per run
description: Each crunes process records its run in a small file of its own, in one flat folder, instead of a shared log or a database, because that needs no locking and was as fast to read.
tags: [history, storage, concurrency]
resource: src/history/
---

# Run history as one file per run

Many crunes processes run at once: called runes, jobs, daemons that go on for days. Each needs to note its start, and later its end.

## Measured

On one Windows computer, with 15,000 runs over 30 days unless noted:

| | Shared log, two lines per run | SQLite | A file per run |
|---|---|---|---|
| Added to a run | 1.9 ms | 7.5 ms | 1 to 3 ms |
| 40 runs at once | none lost | none lost, one waited 143 ms | none lost |
| Last 20 runs of a folder | 114 ms, of 50,000 | 0.3 ms, of 50,000 | about 20 ms |

In the finished program, the recording itself takes about 5 ms of a run: 2.6 for the start, 1.3 for the end, and the rest for noting 10 calls and 330 file accesses. Whole runs differ by more than that from one to the next, so timing them shows nothing reliable.

## Decision

A file per run. No process ever writes another's file, so there is nothing to lock. A shared log is hard to trim while a daemon's start is in its oldest part. SQLite does everything well and costs the most for it.

**The end is appended, not written to a new file that replaces the first.** Windows refuses to replace a file that another program has open for reading, and then the end is lost. Appending also never puts the start at risk.

**One flat folder.** A folder per day saved about 15 ms when reading and nothing else.

**The folder's name is in the file name.** Without it, finding the runs of a rarely used folder meant opening every file, 1.2 seconds instead of 19 ms. The rune's name is not: it saved about 1 ms.

## What it costs

Questions across all entries, such as the slowest of every folder, open every file: about a second for 15,000. If that becomes common, only this module changes. Programs read `crunes history list --format json`, never the files.
