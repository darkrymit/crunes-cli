import { describe, it, expect } from 'vitest'
import { writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { runRuneInIsolate } from '../../../src/rune/isolation/runner.js'

async function captureConsole(body) {
  const file = join(tmpdir(), `crunes-console-${process.pid}-${Math.random().toString(36).slice(2)}.js`)
  await writeFile(file, `export function run() {\n${body}\nreturn 'ok'\n}`)
  const events = []
  try {
    await runRuneInIsolate(file, { allow: [], deny: [] }, [], tmpdir(), {
      onEvent: ev => { if (ev.type === 'log') events.push(ev) },
    })
    return events
  } finally {
    await rm(file, { force: true })
  }
}

describe('sandbox console formatting', () => {
  it('formats objects, arrays, maps, sets, errors, dates, regexps, and typed arrays cleanly', async () => {
    const events = await captureConsole(`
      console.log('label', { a: 1, b: 'hi', nested: [true, null, undefined] })
      console.warn(new Map([['k', 2]]), new Set([1, 'two']))
      console.error(new Error('boom'))
      console.log(new Date('2026-01-02T03:04:05.000Z'), /abc/gi, new Uint8Array([10, 20]))
    `)
    expect(events[0]).toMatchObject({ type: 'log', level: 'log', message: 'label { a: 1, b: "hi", nested: [ true, null, undefined ] }' })
    expect(events[1]).toMatchObject({ type: 'log', level: 'warn', message: 'Map(1) { "k" => 2 } Set(2) { 1, "two" }' })
    expect(events[2].level).toBe('error')
    expect(events[2].message).toContain('Error: boom')
    expect(events[3]).toMatchObject({ type: 'log', level: 'log', message: '2026-01-02T03:04:05.000Z /abc/gi Uint8Array(2) [ 10, 20 ]' })
  })

  it('handles circular references, shared non-circular references, null-prototype objects, and depth limits', async () => {
    const events = await captureConsole(`
      const cyclic = { name: 'root' }; cyclic.self = cyclic
      const shared = { x: 1 }
      const bare = Object.create(null); bare.k = 'v'
      const deep = { a: { b: { c: { d: { e: 1 } } } } }
      console.log(cyclic)
      console.log([shared, shared])
      console.log(bare)
      console.log(deep)
    `)
    expect(events[0].message).toBe('{ name: "root", self: [Circular] }')
    expect(events[1].message).toBe('[ { x: 1 }, { x: 1 } ]')
    expect(events[2].message).toBe('{ k: "v" }')
    expect(events[3].message).toBe('{ a: { b: { c: { d: [Object] } } } }')
  })
})
