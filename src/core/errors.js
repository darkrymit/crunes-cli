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

/** Exit status for a rune that was denied a permission. crunes itself ends no other failure with it. */
export const PERMISSION_STATUS = 77

/** A rune stopped because the rune that called it was. */
export class RuneStoppedError extends Error {
  constructor(runeKey) {
    super(`Rune "${runeKey ?? 'rune'}" was stopped with the rune that called it.`)
    this.name = 'RuneStoppedError'
  }
}

/** Exit status for a call that is wrong before anything has run. */
export const USAGE_STATUS = 2

/** A rune called with arguments it does not take. */
export class UsageError extends Error {
  constructor(message) {
    super(message)
    this.name = 'UsageError'
  }
}

/** `-s` asked for sections by names that none of the rune's sections has. */
export class NoSectionError extends Error {
  constructor(wanted, names) {
    super(`No sections matched "${wanted.join(', ')}". Available: ${[...new Set(names)].join(', ')}`)
    this.name = 'NoSectionError'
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
    this.limitMs = limitMs
  }
}
