import ivm from 'isolated-vm'

const URL_PARTS = ['href', 'protocol', 'username', 'password', 'host', 'hostname', 'port', 'pathname', 'search', 'hash', 'origin']
const partsOf = url => JSON.stringify(Object.fromEntries(URL_PARTS.map(name => [name, url[name]])))

/** Node's own web functions, for web-globals.js inside the isolate. */
export function injectWebHost(setGlobal) {
  const decoders = new Map()
  let nextDecoderId = 1

  setGlobal('$__web_encoding_name', new ivm.Reference(label => new TextDecoder(label).encoding))
  setGlobal('$__web_decoder_open', new ivm.Reference((encoding, fatal, ignoreBOM) => {
    decoders.set(nextDecoderId, new TextDecoder(encoding, { fatal, ignoreBOM }))
    return nextDecoderId++
  }))
  setGlobal('$__web_decoder_decode', new ivm.Reference((id, bytes, stream) => {
    const text = decoders.get(id).decode(bytes, { stream })
    if (!stream) decoders.delete(id)
    return text
  }))
  setGlobal('$__web_decoder_close', new ivm.Reference(id => { decoders.delete(id) }))

  // The copy is made on the way in and out.
  setGlobal('$__web_clone', new ivm.Reference(list => list))

  setGlobal('$__web_form_parse', new ivm.Reference(async (bytes, type) => {
    const form = await new Response(bytes, { headers: { 'content-type': type } }).formData()
    return Promise.all(Array.from(form, async ([name, value]) => typeof value === 'string'
      ? { name, value }
      : { name, file: { name: value.name, type: value.type, bytes: new Uint8Array(await value.arrayBuffer()) } }))
  }))

  setGlobal('$__web_url_parse', new ivm.Reference((input, base) => {
    const url = URL.parse(input, base)
    return url ? partsOf(url) : 'null'
  }))
  setGlobal('$__web_url_set', new ivm.Reference((href, name, value) => {
    const url = new URL(href)
    try {
      url[name] = value
    } catch {
      return 'null'
    }
    return partsOf(url)
  }))
}

/** A rune written for Node may use `Buffer`, which is no web standard: say what to use instead. */
export function explainMissingBuffer(err) {
  if (err?.message !== 'Buffer is not defined') return err
  const hint = "Buffer is not defined. Runes have web standards only: use TextEncoder and TextDecoder for text, "
    + "Uint8Array for bytes, and codec from '@utils' for hex and base64."
  err.stack = err.stack?.replace(err.message, () => hint)
  err.message = hint
  return err
}
