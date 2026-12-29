# history

The local record of rune runs, one file per crunes process under `<store>/history/`. Full docs: `docs/knowledge-bases/crunes-cli/modules/history.md`

## Files

- **index.js** — Writing: `recordStart(rune, cwd, { repl })`, `recordUse(rawArgs, parsed, schema, call)`, `recordFailure(code, { message, limitMs })`, `recordCutOff(caller)`, `recordCall({ rune } | { run } | { http }, caller)`, which returns what to call at its end, `notingFiles(fn, counts)`, `dropRecord()`; the end is added when the process exits. Reading: `readHistory(filters)`. Upkeep: `removeOld(now)`, `clearHistory()`.
- **commands/list.js** — `crunes history list [rune]`.
- **commands/show.js** — `crunes history show <id>`.
- **commands/clear.js** — `crunes history clear`.
