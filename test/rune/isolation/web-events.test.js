import { describe, it, expect } from 'vitest'
import { sandboxTools } from './same-as-node.js'

const { inSandbox, sameAsNode } = sandboxTools()

describe('EventTarget and Event', () => {
  it('calls each listener as Node does: once, in order, with the right this and target', async () => {
    await sameAsNode(`
      const t = new EventTarget(), log = [], f = () => log.push('f'), o = { handleEvent(e) { log.push(['o', this === o, e.target === t]) } }
      t.addEventListener('x', f); t.addEventListener('x', f); t.addEventListener('x', f, true); t.addEventListener('x', o)
      t.addEventListener('x', () => log.push('once'), { once: true }); t.addEventListener('x', null); t.addEventListener('y', () => log.push('y'))
      const e = new Event('x'); t.dispatchEvent(e); t.dispatchEvent(e)
      t.removeEventListener('x', f); t.removeEventListener('x', o); t.dispatchEvent(new Event('x'))
      return [log, e.target === t, e.currentTarget, e.eventPhase]`)
  })

  it('stops, cancels and removes while an event is on its way', async () => {
    await sameAsNode(`
      const out = []
      for (const act of ['preventDefault', 'stopPropagation', 'stopImmediatePropagation']) for (const cancelable of [true, false]) {
        const t = new EventTarget(), log = []
        t.addEventListener('x', e => { e[act](); log.push(1); t.removeEventListener('x', third) })
        t.addEventListener('x', () => log.push(2))
        const third = () => log.push(3); t.addEventListener('x', third)
        const e = new Event('x', { cancelable }); out.push(t.dispatchEvent(e), log, e.defaultPrevented)
      }
      const t = new EventTarget(); t.addEventListener('x', e => e.preventDefault(), { passive: true })
      out.push(t.dispatchEvent(new Event('x', { cancelable: true })))
      const c = new AbortController(); let n = 0; t.addEventListener('z', () => n++, { signal: c.signal }); t.dispatchEvent(new Event('z')); c.abort(); t.dispatchEvent(new Event('z'))
      return [out, n, attempt(() => t.dispatchEvent({ type: 'x' })), attempt(() => new Event()), new CustomEvent('c', { detail: { a: 1 } }).detail, new CustomEvent('c').detail, new Event('x', { bubbles: true }).bubbles]`)
  })

  it('follows the DOM standard where Node does not: the target while a listener runs, and one added meanwhile', async () => {
    expect(await inSandbox(`
      const t = new EventTarget(), log = []
      t.addEventListener('x', e => { log.push(e.currentTarget === t, e.eventPhase, e.composedPath()[0] === t); t.addEventListener('x', () => log.push('late')) })
      t.dispatchEvent(new Event('x')); return log.join()`)).toBe('true,2,true')
  })

  it('ends the rune with an error of a listener, after the other listeners ran', async () => {
    await expect(inSandbox(`
      const t = new EventTarget(); let second = false
      t.addEventListener('x', () => { throw new Error('from the listener') }); t.addEventListener('x', () => { second = true })
      t.dispatchEvent(new Event('x')); if (!second) return 'the second did not run'
      await new Promise(r => setTimeout(r, 20)); return 'went on'`)).rejects.toThrow('from the listener')
  })
})

describe('AbortSignal', () => {
  it('has the reasons, handlers and errors of Node', async () => {
    await sameAsNode(`
      const show = r => r instanceof DOMException ? [r.name, r.code, r.message, r instanceof Error] : r
      const c = new AbortController(), log = []; c.signal.onabort = () => log.push('replaced'); c.signal.onabort = e => log.push(['on', e.type, e.target === c.signal]); c.signal.addEventListener('abort', () => log.push('listener'))
      c.abort(); c.abort('again')
      const slow = AbortSignal.timeout(5); await new Promise(r => setTimeout(r, 60))
      return [log, show(c.signal.reason), show(slow.reason), AbortSignal.abort('why').reason, show(AbortSignal.abort().reason), attempt(() => c.signal.throwIfAborted()), attempt(() => new AbortSignal()), c.signal instanceof EventTarget]`)
  })

  it('any() follows all its signals, also through another any(), and fires once', async () => {
    await sameAsNode(`
      const a = new AbortController(), b = new AbortController(), s = AbortSignal.any([a.signal, b.signal]), t = AbortSignal.any([s, a.signal, b.signal]); let n = 0
      t.addEventListener('abort', () => n++); s.addEventListener('abort', () => { if (t.aborted) n += 10 })
      a.abort('first'); b.abort('second')
      return [s.reason, t.reason, n, AbortSignal.any([]).aborted, AbortSignal.any([AbortSignal.abort('done'), b.signal]).reason, attempt(() => AbortSignal.any([{}]))]`)
  })
})

it('DOMException is like the one of Node', async () => {
  await sameAsNode(`
    const all = [new DOMException(), new DOMException('m', 'NotFoundError'), new DOMException('m', 'MadeUp'), new DOMException('m', { name: 'DataError', cause: 5 })]
    return [all.map(e => [e.name, e.message, e.code, e.cause, String(e), e instanceof Error]), 'INDEX_SIZE HIERARCHY_REQUEST WRONG_DOCUMENT INVALID_CHARACTER NO_MODIFICATION_ALLOWED NOT_FOUND NOT_SUPPORTED INUSE_ATTRIBUTE INVALID_STATE SYNTAX INVALID_MODIFICATION NAMESPACE INVALID_ACCESS TYPE_MISMATCH SECURITY NETWORK ABORT URL_MISMATCH QUOTA_EXCEEDED TIMEOUT INVALID_NODE_TYPE DATA_CLONE'.split(' ').map(n => DOMException[n + '_ERR']),
      attempt(() => structuredClone(() => 1)), attempt(() => atob('*'))]`)
})
