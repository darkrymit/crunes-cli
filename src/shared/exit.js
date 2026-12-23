/** How long Node may take to finish by itself before it is ended. */
const EXIT_GRACE_MS = 2_000

let isolateStillEnding = false

/**
 * Call this when an isolate is disposed while its code may still be running. dispose() returns
 * before the isolate's own thread has ended, and process.exit() would then shut V8 down under that
 * thread, which crashes or hangs Node.
 */
export function noteIsolateStillEnding() {
  isolateStillEnding = true
}

/**
 * End with `code` after a rune. Use this instead of process.exit(). Normally that is as soon as the
 * output is written, whatever the rune was still waiting for. With an isolate still ending, Node
 * finishes by itself: that waits for the isolate's thread, because it holds the event loop open.
 */
export function exitAfterRune(code) {
  process.exitCode = code
  if (isolateStillEnding) setTimeout(() => process.exit(code), EXIT_GRACE_MS).unref()
  else process.stdout.write('', () => process.exit(code))
}
