import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import ivm from 'isolated-vm'
import { withTimeLimit } from '../../../src/rune/isolation/time-limit.js'
import { RuneTimeoutError } from '../../../src/core/errors.js'

describe('withTimeLimit', () => {
  let isolate, context

  beforeEach(async () => {
    isolate = new ivm.Isolate({ memoryLimit: 64 })
    context = await isolate.createContext()
    await context.global.set('$wait', new ivm.Reference(ms => new Promise(resolve => setTimeout(resolve, ms))))
  })
  afterEach(() => { if (!isolate.isDisposed) isolate.dispose() })

  const WAIT = ms => `await $wait.apply(undefined, [${ms}], { result: { promise: true } });`
  const work = body => () => context.evalClosure(`return (async () => { ${body} })()`, [], { result: { promise: true, copy: true } })

  it('busyMs stops an endless loop, before and after an await', async () => {
    await expect(withTimeLimit(work('while (true) {}'), { isolate, runeKey: 'k', busyMs: 600 })).rejects.toThrow(RuneTimeoutError)
  })

  it('busyMs stops an endless loop that starts after an await', async () => {
    await expect(withTimeLimit(work(`${WAIT(20)} while (true) {}`), { isolate, runeKey: 'k', busyMs: 600 })).rejects.toThrow('Rune "k" timed out after 0.6s and was stopped.')
  })

  it('busyMs lets a rune wait for longer than the limit', async () => {
    await expect(withTimeLimit(work(`${WAIT(1500)} return 'answered'`), { isolate, busyMs: 600 })).resolves.toBe('answered')
  })

  it('limitMs counts waiting too', async () => {
    await expect(withTimeLimit(work(`${WAIT(5000)}`), { isolate, runeKey: 'k', limitMs: 300 })).rejects.toThrow('timed out after 0.3s')
  })

  it("passes on the work's own error", async () => {
    await expect(withTimeLimit(work('throw new Error("its own")'), { isolate, limitMs: 5000 })).rejects.toThrow('its own')
  })
})
