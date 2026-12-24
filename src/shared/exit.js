/** How long Node may take to finish by itself before it is ended. */
const EXIT_GRACE_MS = 2_000

/** The same after web requests. Forcing Node to end is safe again some 150 ms after them. */
const REQUEST_GRACE_MS = 500

let isolateStillEnding = false
let requestsMade = false

/**
 * Call this when an isolate is disposed while its code may still be running. dispose() returns
 * before the isolate's own thread has ended, and process.exit() would then shut V8 down under that
 * thread, which crashes or hangs Node.
 */
export function noteIsolateStillEnding() {
  isolateStillEnding = true
}

/** Call this for each web request: process.exit() right after several at once crashes Node on Windows. */
export function noteRequest() {
  requestsMade = true
}

/**
 * End with `code` after a rune. Use this instead of process.exit(). Normally that is as soon as the
 * output is written, whatever the rune was still waiting for. With an isolate still ending, Node
 * finishes by itself: that waits for the isolate's thread, because it holds the event loop open.
 * After web requests it does too, which takes no time unless something else is still open.
 */
export function exitAfterRune(code) {
  process.exitCode = code
  const grace = isolateStillEnding ? EXIT_GRACE_MS : requestsMade ? REQUEST_GRACE_MS : 0
  if (grace) setTimeout(() => process.exit(code), grace).unref()
  else process.stdout.write('', () => process.exit(code))
}
