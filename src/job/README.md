# job

Background job tracking: create, list, kill, and garbage-collect rune-spawned processes. Each job is persisted under `<projectDir>/.crunes/jobs/<id>/` as `job.json` plus `stdout.log`, `stderr.log`, `stdin.log`. Full docs: `docs/knowledge-bases/crunes-cli/modules/job.md`

## Files

- **index.js** — Re-exports all exports from `registry.js`.
- **registry.js** — `createJob(pid, opts)` — creates a job dir and `job.json` record, returns `{ id }`. `getJob(projectDir, id)` — retrieves a single job by project dir and id. `listJobs(projectDir, { all })` — lists the jobs of a folder, or of every known one. `deleteJob(projectDir, id)` — removes the job directory. `clearJobs(projectDir, { all })` — removes finished jobs and returns how many. `removeOldJobs(projectDir)` — removes jobs that finished more than `KEEP_DAYS` ago; `createJob` calls it now and then. `updateJobPid(projectDir, id, pid)` — updates the PID of an existing job. `resolveJobId(id, jobs)` — resolves an ambiguous job ID via prefix matching. `isRunning(record, { fresh })` — whether the job itself still runs, not another program with its reused number. `isNumberReused(record)` — whether another program has its number. `isAlive(pid)` — checks if a process with this number is running. `jobStdoutPath(projectDir, id)`, `jobStderrPath(projectDir, id)`, `jobStdinPath(projectDir, id)` — return log file paths for a job.
- **process-start.js** — `processStarts()` — when every process on this computer started, by number.
- **commands/list.js** — `handler({ projectDir, format, all })` — shows running jobs and how many have finished. Deletes nothing.
- **commands/clear.js** — `handler({ projectDir, all })` — removes finished jobs with their logs.
- **commands/kill.js** — `handler({ id, projectDir })` — terminates a background job with SIGTERM and removes its record. A job that already ended is only removed.

## Related Modules

- `rune` — `isolation/runner.js` calls `createJob` when spawning background rune processes.
- `project` — `loadProjects` names the folders `--all` covers.
