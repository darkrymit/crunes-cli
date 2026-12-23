import path from 'node:path'
import { isVerbose } from '../../shared/output.js'

const CODE_MISTAKES = new Set(['TypeError', 'ReferenceError', 'RangeError'])

/** The place in the user's own code an error came from, or null: the first frame that is not crunes's. */
function placeOf(err, projectRoot) {
  for (const line of String(err.stack ?? '').split('\n')) {
    const file = line.match(/^\s+at (?:.*\()?((?:\/|[A-Za-z]:[\\/]).+\.[cm]?js:\d+:\d+)\)?$/)?.[1]
    if (!file) continue
    return /crunes\.cjs:\d+:\d+$/.test(file) ? null : path.relative(projectRoot, file).replace(/\\/g, '/')
  }
  return null
}

/**
 * An error of a rune as it is shown. One the rune throws to say something is only its message; one
 * the engine throws is a mistake in the code, whose message is little use without its place.
 */
export function errorText(err, projectRoot) {
  if (isVerbose) return err.stack || err.message
  const place = CODE_MISTAKES.has(err.name) ? placeOf(err, projectRoot) : null
  return place ? `${err.message}\n    at ${place}` : err.message
}
