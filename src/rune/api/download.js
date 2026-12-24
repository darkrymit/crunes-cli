/** How much of an answer is read before the rune asks for it. A small one is then done with, read or not. */
const AHEAD_BYTES = 1 << 20

/**
 * Reads the body of a response for a rune, which takes it piece by piece with next(). The server has to
 * wait while the rune does. `onEnd(err)` is called once: when all was read, it failed or was cancelled.
 */
export function openDownload(body, onEnd) {
  const reader = body.getReader()
  const waiting = []
  let size = 0
  let ended = false
  let error = null
  let wakeReader = () => {}
  let wakeRune = () => {}

  const end = err => {
    if (ended) return
    ended = true
    error = err ?? null
    onEnd(err)
    wakeRune()
  }
  const readAhead = async () => {
    while (!ended) {
      if (size >= AHEAD_BYTES) {
        await new Promise(resolve => { wakeReader = resolve })
        continue
      }
      const { done, value } = await reader.read()
      if (done) return end()
      waiting.push(value)
      size += value.byteLength
      wakeRune()
    }
  }
  readAhead().catch(end)

  return {
    /** The next piece, or null after the last one. */
    async next() {
      while (!waiting.length && !ended) await new Promise(resolve => { wakeRune = resolve })
      if (error) throw error
      if (!waiting.length) return null
      const piece = waiting.shift()
      size -= piece.byteLength
      wakeReader()
      return piece
    },
    cancel() {
      waiting.length = 0
      end()
      wakeReader()
      reader.cancel().catch(() => {})
    },
  }
}
