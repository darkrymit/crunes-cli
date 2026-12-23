import ivm from 'isolated-vm'

/** Why a request failed: Node keeps it in the cause. An aborted one has a number there, which is no such code. */
export function systemCode(err) {
  return [err.code, err.cause?.code].find(code => typeof code === 'string')
}

/**
 * An error loses every property but its message and stack on its way into an isolate, and with them
 * the `code` a rune tells a missing file by. So the code travels as the last line of the stack; the
 * bootstrap takes it from there and makes it a property again (__withErrorCodes).
 */
function keepCode(err) {
  if (typeof err?.code === 'string' && /^\w+$/.test(err.code) && typeof err.stack === 'string') {
    const line = `\n    code: ${err.code}`
    if (!err.stack.includes(line)) err.stack += line
  }
  throw err
}

/** `reference`, a host function a rune can call, with the code of its errors kept. */
export function keepingErrorCodes(reference) {
  if (!(reference instanceof ivm.Reference) || reference.typeof !== 'function') return reference
  const fn = reference.deref()
  return new ivm.Reference((...args) => {
    let result
    try {
      result = fn(...args)
    } catch (err) {
      keepCode(err)
    }
    if (typeof result?.then !== 'function') return result
    const kept = result.then(value => value, keepCode)
    // The isolate gets the rejection; without this, Node would report it as unhandled too.
    kept.catch(() => {})
    return kept
  })
}
