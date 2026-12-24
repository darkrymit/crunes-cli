import * as p from '@clack/prompts'
import { deleteSqliteDb } from '../index.js'
import { fail } from '../../shared/output.js'

export async function handler({ id, yes, projectDir, plugin }) {
  if (!yes) {
    const confirm = await p.confirm({ message: `Delete SQLite database matching "${id}"?` })
    if (p.isCancel(confirm) || !confirm) { p.cancel('Cancelled.'); process.exit(0) }
  }
  let result
  try {
    result = await deleteSqliteDb(id, projectDir, { plugin })
  } catch (err) {
    fail(err.message)
  }
  console.log(`Deleted SQLite database "${result.name}".`)
}
