import { RuneStoppedError, RuneTimeoutError } from '../../core/errors.js'

/** Without a time limit of its own, a rune may keep the processor busy this long without a pause. */
export const DEFAULT_BUSY_LIMIT_MS = 30_000
const SAMPLE_MS = 250
/** How much of a sample must be spent computing for the isolate to count as busy throughout. */
const BUSY_SHARE = 0.8

/**
 * Run `work` under a rune's time limits and reject with RuneTimeoutError when one is passed.
 *
 * limitMs — everything counts: computing, waiting for a command, a request or a timer.
 * busyMs  — only computing without a pause counts, so a rune may wait as long as it needs but an
 *           endless loop still ends. V8's own timeout covers a loop only until the first `await`,
 *           which is why the isolate's processor time is watched here.
 * signal  — stops the rune because the one that called it was stopped.
 *
 * The caller disposes the isolate afterwards; that is what stops code still running in it.
 */
export async function withTimeLimit(work, { isolate, runeKey = null, limitMs = null, busyMs = null, signal = null }) {
  const running = work()
  if (limitMs == null && busyMs == null && !signal) return running
  // Once the limit has won, the isolate is disposed under the work, which then rejects unheard.
  running.catch(() => {})

  let timer
  let onAbort
  const passed = new Promise((_, reject) => {
    onAbort = () => reject(new RuneStoppedError(runeKey))
    if (signal?.aborted) onAbort()
    signal?.addEventListener('abort', onAbort)
    if (limitMs != null) {
      timer = setTimeout(() => reject(new RuneTimeoutError(runeKey, limitMs)), limitMs)
      return
    }
    if (busyMs == null) return
    let busyFor = 0
    let lastCpu = isolate.cpuTime
    let lastWall = performance.now()
    timer = setInterval(() => {
      let cpu
      try {
        cpu = isolate.cpuTime
      } catch {
        // Out of memory: the isolate has ended, and `running` rejects.
        clearInterval(timer)
        return
      }
      const wall = performance.now()
      const busy = Number(cpu - lastCpu) / 1e6 >= (wall - lastWall) * BUSY_SHARE
      busyFor = busy ? busyFor + (wall - lastWall) : 0
      lastCpu = cpu
      lastWall = wall
      if (busyFor >= busyMs) reject(new RuneTimeoutError(runeKey, busyMs))
    }, SAMPLE_MS)
  })

  try {
    return await Promise.race([running, passed])
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}
