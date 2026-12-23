/** How long Node may take to finish by itself before it is ended. */
const EXIT_GRACE_MS = 2_000

/**
 * End with `code` once nothing is running any more. Use this instead of process.exit() after a
 * rune may have been stopped: isolate.dispose() returns before the isolate's own thread has
 * ended, and process.exit() then shuts V8 down under that thread, which crashes or hangs Node.
 * The thread keeps Node's event loop open, so finishing by itself waits for it.
 */
export function exitWhenIdle(code) {
  process.exitCode = code
  setTimeout(() => process.exit(code), EXIT_GRACE_MS).unref()
}
