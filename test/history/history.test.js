import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { getHistoryPath } from '../../src/store/index.js'
import { readHistory, recordCall, recordEnd, recordStart, removeOld } from '../../src/history/index.js'
import { sleeper } from '../job/sleeper.js'
import { duration, result } from '../../src/history/commands/list.js'

beforeEach(() => {
  rmSync(getHistoryPath(), { recursive: true, force: true })
  mkdirSync(getHistoryPath(), { recursive: true })
})

describe('removeOld', () => {
  it('removes entries older than 30 days and leaves other files alone', () => {
    const kept = ['2026-11-24T120000.000Z~2~app.jsonl', '2026-12-23T120000.000Z~3~app.jsonl', 'notes.txt']
    for (const name of ['2026-11-22T120000.000Z~1~app.jsonl', '2025-01-01T000000.000Z~9~x.jsonl', ...kept]) {
      writeFileSync(path.join(getHistoryPath(), name), '')
    }
    removeOld(Date.parse('2026-12-23T12:00:00.000Z'))
    expect(readdirSync(getHistoryPath()).sort()).toEqual(kept)
  })
})

describe('a run without an end', () => {
  it('is not running when another program has its number', async () => {
    const other = sleeper()
    const entry = at => writeFileSync(path.join(getHistoryPath(), `${at.replaceAll(':', '')}~${other.pid}~app.jsonl`),
      JSON.stringify({ at, rune: 'x', cwd: process.cwd(), pid: other.pid }) + '\n')
    try {
      entry(new Date().toISOString())
      entry(new Date(Date.now() - 120_000).toISOString())
      entry('2020-01-01T00:00:00.000Z')
      expect((await readHistory()).map(run => run.state)).toEqual(['running', 'unfinished', 'unfinished'])
    } finally {
      other.kill()
    }
  })
})

describe('the calls of a run', () => {
  it('are counted beyond the first thousand, as a daemon may make them for days', () => {
    recordStart('daemon', process.cwd())
    for (let i = 0; i < 1005; i++) recordCall({ rune: 'x' })({ exit: 0 })
    recordEnd(0)
    const [name] = readdirSync(getHistoryPath())
    const run = JSON.parse(readFileSync(path.join(getHistoryPath(), name), 'utf8').trim().split('\n').at(-1))
    expect([run.calls.length, run.moreCalls]).toEqual([1000, 5])
    expect(result(run)).toBe('ok, 1000+ calls')
  })
})

describe('how an entry reads', () => {
  it('says how a run ended', () => {
    expect(result({ exit: 0, calls: [{ rune: 'a' }, { run: 'git' }] })).toBe('ok, 1 call')
    expect(result({ exit: 77, code: 'PERMISSION_DENIED', denied: 'fs.write' })).toBe('denied fs.write')
    expect(result({ exit: 124, code: 'TIMEOUT', job: true })).toBe('timed out, job')
    expect(result({ exit: 7 })).toBe('exit 7')
    expect(result({ exit: 1, code: 'NOT_KNOWN_YET' })).toBe('exit 1')
    expect(result({ state: 'unfinished' })).toBe('never finished')
    expect(result({ exit: 124, code: 'TIMEOUT', limitMs: 4000 })).toBe('timed out after 4.0 s')
    expect(result({ code: 'CUT_OFF' })).toBe('cut off')
    expect(result({ status: 200 })).toBe('ok')
    expect(result({ status: 404 })).toBe('status 404')
    expect(result({ code: 'ECONNREFUSED' })).toBe('ECONNREFUSED')
    expect(result({ from: 5 })).toBe('not finished')
  })

  it('says how long it took', () => {
    expect([312, 6800, 90_000, 11_520_000].map(duration)).toEqual(['312 ms', '6.8 s', '2 min', '3 h 12 min'])
  })
})
