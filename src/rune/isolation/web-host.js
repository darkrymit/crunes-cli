import zlib from 'node:zlib'
import ivm from 'isolated-vm'
import pkg from '../../../package.json' with { type: 'json' }

const URL_PARTS = ['href', 'protocol', 'username', 'password', 'host', 'hostname', 'port', 'pathname', 'search', 'hash', 'origin']
const partsOf = url => JSON.stringify(Object.fromEntries(URL_PARTS.map(name => [name, url[name]])))

const ZIP_CLASSES = {
  gzip: [zlib.Gzip, zlib.Gunzip],
  deflate: [zlib.Deflate, zlib.Inflate],
  'deflate-raw': [zlib.DeflateRaw, zlib.InflateRaw],
}

/** Compresses or decompresses piece by piece: feed() a piece, then take what comes of it until next() is null. */
function openZip(format, compress) {
  const Zip = ZIP_CLASSES[format][compress ? 0 : 1]
  const zip = new Zip(compress ? {} : { rejectGarbageAfterEnd: true })
  let hungry = true
  let error = null
  let wake = () => {}
  const settle = err => {
    hungry = true
    error ??= err ?? null
    wake()
  }
  zip.on('readable', () => wake())
  zip.on('end', () => settle())
  zip.on('error', settle)
  return {
    feed(bytes) {
      hungry = false
      if (bytes) zip.write(bytes, settle)
      else zip.end()
    },
    async next() {
      for (;;) {
        if (error) throw error
        const piece = zip.read()
        if (piece) return new Uint8Array(piece)
        if (hungry) return null
        await new Promise(resolve => { wake = resolve })
      }
    },
    close() { zip.destroy() },
  }
}

const PATTERN_PARTS = ['protocol', 'username', 'password', 'hostname', 'port', 'pathname', 'search', 'hash', 'hasRegExpGroups']
const given = (...args) => args.filter(arg => arg !== undefined)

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

  setGlobal('$__web_facts', JSON.stringify({ timeOrigin: performance.timeOrigin, userAgent: `crunes/${pkg.version}` }))

  const zips = new Map()
  let nextZipId = 1
  setGlobal('$__web_zip_open', new ivm.Reference((format, compress) => {
    zips.set(nextZipId, openZip(format, compress))
    return nextZipId++
  }))
  setGlobal('$__web_zip_feed', new ivm.Reference((id, bytes) => { zips.get(id).feed(bytes) }))
  setGlobal('$__web_zip_next', new ivm.Reference(id => zips.get(id).next()))
  setGlobal('$__web_zip_close', new ivm.Reference(id => {
    zips.get(id)?.close()
    zips.delete(id)
  }))

  const patterns = new Map()
  let nextPatternId = 1
  setGlobal('$__web_pattern_open', new ivm.Reference((input, base, options) => {
    const pattern = new URLPattern(...given(input, base), options)
    patterns.set(nextPatternId, pattern)
    return { id: nextPatternId++, ...Object.fromEntries(PATTERN_PARTS.map(name => [name, pattern[name]])) }
  }))
  setGlobal('$__web_pattern_exec', new ivm.Reference((id, input, base) => patterns.get(id).exec(...given(input, base))))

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
