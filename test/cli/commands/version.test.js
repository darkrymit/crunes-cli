import { describe, it, expect } from 'vitest'
import { isNewer } from '../../../src/cli/commands/version.js'

describe('isNewer', () => {
  it.each([
    ['0.15.0', '0.14.10'], ['0.14.10', '0.14.9'], ['1.0.0', '0.99.99'], ['0.15.0', '0.15.0-beta.1'],
  ])('%s comes after %s', (latest, current) => {
    expect(isNewer(latest, current)).toBe(true)
    expect(isNewer(current, latest)).toBe(false)
  })

  it('the same version is not newer', () => {
    expect(isNewer('0.14.10', '0.14.10')).toBe(false)
  })
})
