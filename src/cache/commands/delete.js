import * as p from '@clack/prompts'
import { deleteCacheBucket } from '../index.js'
import { fail } from '../../shared/output.js'

export async function handler({ id, yes, projectDir }) {
  if (!yes) {
    const confirm = await p.confirm({ message: `Delete cache bucket matching "${id}"?` })
    if (p.isCancel(confirm) || !confirm) { p.cancel('Cancelled.'); process.exit(0) }
  }
  let result
  try {
    result = await deleteCacheBucket(id, projectDir)
  } catch (err) {
    fail(err.message)
  }
  console.log(`Deleted cache bucket "${result.name}".`)
}
