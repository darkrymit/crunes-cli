export class CircularRuneError extends Error {
  constructor(chain) {
    super(`Circular rune call: ${chain.join(' → ')}`)
    this.name = 'CircularRuneError'
  }
}

/** Exit status for a rune stopped by its time limit — the convention of timeout(1). */
export const TIMEOUT_STATUS = 124

export class RuneTimeoutError extends Error {
  constructor(runeKey, limitMs) {
    super(`Rune "${runeKey ?? 'rune'}" timed out after ${limitMs / 1000}s and was stopped.`)
    this.name = 'RuneTimeoutError'
  }
}
