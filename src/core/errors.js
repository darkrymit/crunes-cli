/** A rune at the end of a chain of runes that all wait for the next one. */
export class CallDepthError extends Error {
  constructor(keys, max) {
    const shown = keys.length > 8 ? [...keys.slice(0, 3), '…', ...keys.slice(-3)] : keys
    super(
      `Runes call each other too deep: ${shown.join(' → ')} (more than ${max} waiting for each other). ` +
      `If that is intended, set CRUNES_MAX_CALL_DEPTH to a higher number. To keep running, start a job instead: nothing waits for it.`
    )
    this.name = 'CallDepthError'
  }
}

/** Exit status for a rune stopped by its time limit — the convention of timeout(1). */
export const TIMEOUT_STATUS = 124

/** A rune stopped because the rune that called it was. */
export class RuneStoppedError extends Error {
  constructor(runeKey) {
    super(`Rune "${runeKey ?? 'rune'}" was stopped with the rune that called it.`)
    this.name = 'RuneStoppedError'
  }
}

/** A script rune whose output crunes captured ended with a status other than 0. */
export class ScriptExitError extends Error {
  constructor(runeKey, exitCode, signal) {
    super(`Rune "${runeKey}" exited with status ${exitCode}${signal ? ` (${signal})` : ''}.`)
    this.name = 'ScriptExitError'
    this.exitCode = exitCode
  }
}

export class RuneTimeoutError extends Error {
  constructor(runeKey, limitMs) {
    super(`Rune "${runeKey ?? 'rune'}" timed out after ${limitMs / 1000}s and was stopped.`)
    this.name = 'RuneTimeoutError'
  }
}
