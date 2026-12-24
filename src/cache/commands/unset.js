import { deleteCacheKey } from '../index.js'
import { fail } from '../../shared/output.js'

export async function handler({ id, key: keyName, projectDir }) {
  let result
  try {
    result = await deleteCacheKey(id, keyName, projectDir)
  } catch (err) {
    fail(err.message)
  }
  console.log(`Removed key "${keyName}" from "${result.name}".`)
}
