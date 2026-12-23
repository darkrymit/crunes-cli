import { spawnSync } from 'node:child_process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { childEnv, enterCall, jobEnv, readCallChain, withCall } from '../../src/rune/call-chain.js'

afterEach(() => vi.unstubAllEnvs())

const inherit = chain => vi.stubEnv('CRUNES_CALL_CHAIN', childEnv(chain).CRUNES_CALL_CHAIN)

describe('the chain of waiting runes', () => {
  it('reaches a child process, and not a job', () => {
    inherit(withCall('a', []))
    expect(withCall('b').map(([, key]) => key)).toEqual(['a', 'b'])
    expect(jobEnv()).not.toHaveProperty('CRUNES_CALL_CHAIN')
  })

  it('leaves out callers that have ended', () => {
    const { pid } = spawnSync(process.execPath, ['-e', ''])
    inherit([[pid, 'ended'], [process.pid, 'waiting']])
    expect(readCallChain()).toEqual([[process.pid, 'waiting']])
  })

  it('is empty when the variable holds something else', () => {
    for (const value of ['', 'x', '{}', '[1]', '[[1]]']) {
      vi.stubEnv('CRUNES_CALL_CHAIN', value)
      expect(readCallChain()).toEqual([])
    }
  })

  it('may be as long as CRUNES_MAX_CALL_DEPTH says, and 16 otherwise', () => {
    const callers = n => Array.from({ length: n }, () => [process.pid, 'r'])
    expect(enterCall('r', callers(15))).toHaveLength(16)
    expect(() => enterCall('r', callers(16))).toThrow('more than 16 waiting')
    vi.stubEnv('CRUNES_MAX_CALL_DEPTH', '2')
    expect(() => enterCall('r', callers(2))).toThrow('r → r → r')
    vi.stubEnv('CRUNES_MAX_CALL_DEPTH', 'nonsense')
    expect(enterCall('r', callers(15))).toHaveLength(16)
  })
})
