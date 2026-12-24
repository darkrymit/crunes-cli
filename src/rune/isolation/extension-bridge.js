// The connection between a rune and an extension. This file runs on both sides: in the sandbox, where
// it gives the rune its functions, and in crunes, which uses pack() and unpack(). So it imports nothing
// and touches the sandbox's globals only inside functions.

const nameOf = value => {
  const name = typeof value === 'object' || typeof value === 'function' ? value.constructor?.name || 'object without a type' : typeof value
  return `${/^[aeiou]/i.test(name) ? 'an' : 'a'} ${name}`
}

/**
 * `value` as something that can be copied across: text, numbers, dates, bytes, lists and plain objects.
 * `special` may take in anything else, such as a stream: what it returns goes into `marks`, with the
 * place it stood in. Everything it does not take is refused with the message `refuse` makes.
 */
export function pack(value, special, refuse) {
  const marks = []
  const path = []
  const inner = (v, key) => {
    path.push(key)
    const packed = visit(v)
    path.pop()
    return packed
  }
  const visit = v => {
    if (v == null || ['string', 'number', 'boolean', 'bigint'].includes(typeof v)) return v
    if (v instanceof Date || v instanceof ArrayBuffer) return v
    // A copy, because the bytes may be a small part of a buffer that also holds something else.
    if (v instanceof Uint8Array) return new Uint8Array(v)
    if (Array.isArray(v)) return v.map(inner)
    const mark = special(v)
    if (mark) {
      marks.push({ ...mark, path: [...path] })
      return null
    }
    const prototype = typeof v === 'object' ? Object.getPrototypeOf(v) : undefined
    if (prototype !== Object.prototype && prototype !== null) throw new TypeError(refuse(nameOf(v)))
    return Object.fromEntries(Object.entries(v).map(([key, x]) => [key, inner(x, key)]))
  }
  return { data: visit(value), marks }
}

/** The value pack() was given, with what `revive` makes of each mark. */
export function unpack({ data, marks }, revive) {
  const root = { data }
  for (const { path, ...mark } of marks) {
    const steps = ['data', ...path]
    const last = steps.pop()
    steps.reduce((at, key) => at[key], root)[last] = revive(mark)
  }
  return root.data
}

// ─── The sandbox side ────────────────────────────────────────────────────────

/** Streams the rune handed over, by the number the extension reads them under. */
const handedOver = new Map()
let lastStream = 0

/** The next piece of a stream the rune handed over; crunes calls this. */
export async function pull(id, cancelled) {
  const stream = handedOver.get(id)
  if (!stream) return { done: true }
  if (cancelled) {
    handedOver.delete(id)
    await stream.reader.cancel()
    return { done: true }
  }
  const { done, value } = await stream.reader.read()
  if (done) handedOver.delete(id)
  return done ? { done } : pack(value, () => null, stream.refuse)
}

async function call(extension, id, name, args) {
  const refuse = what => `The extension "${extension}" was given ${what}. A rune can hand it text, numbers, dates, bytes, lists, plain objects and streams.`
  const packed = pack(args, value => {
    if (!(value instanceof ReadableStream)) return null
    handedOver.set(++lastStream, { reader: value.getReader(), refuse })
    return { stream: lastStream }
  }, refuse)
  const answer = await globalThis.$__utils_extension.apply(
    undefined, [extension, id, name, packed.data, packed.marks],
    { arguments: { copy: true }, result: { promise: true, copy: true } }
  )
  if (answer.error) throw Object.assign(new Error(answer.error.message), answer.error)
  return unpack(answer, mark => mark.stream ? streamOf(extension, mark.stream) : connectionOf(extension, mark))
}

function streamOf(extension, id) {
  return new ReadableStream({
    async pull(controller) {
      const { done, value } = await call(extension, id, 'read', [])
      if (done) controller.close()
      else controller.enqueue(value)
    },
    cancel: () => call(extension, id, 'close', []),
  }, { highWaterMark: 0 })
}

function connectionOf(extension, { handle, methods }) {
  const connection = Object.fromEntries(methods.map(name => [name, (...args) => call(extension, handle, name, args)]))
  if (connection.close && Symbol.asyncDispose) connection[Symbol.asyncDispose] = connection.close
  return connection
}

/** What a rune imports: the functions of the host half, or what the sandbox half makes of them. */
export function extend(extension, functions, sandboxHalf) {
  const ofHost = name => (...args) => call(extension, 0, name, args)
  if (sandboxHalf === undefined) return Object.fromEntries(functions.map(name => [name, ofHost(name)]))
  if (typeof sandboxHalf !== 'function') throw new Error(`The sandbox half of the extension "${extension}" must export a function as default.`)
  const made = sandboxHalf(new Proxy({}, { get: (_, name) => typeof name === 'string' ? ofHost(name) : undefined }))
  const different = [...new Set([...functions, ...Object.keys(made)])].filter(name => !functions.includes(name) || typeof made[name] !== 'function')
  if (different.length) throw new Error(`The extension "${extension}" and its plugin.json do not name the same functions: ${different.join(', ')}`)
  return made
}
