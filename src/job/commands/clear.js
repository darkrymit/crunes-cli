import { output } from '../../shared/output.js'
import { clearJobs } from '../registry.js'

export async function handler({ projectDir, all = false }) {
  const removed = await clearJobs(projectDir, { all })
  output.success(`Removed ${removed} finished ${removed === 1 ? 'job' : 'jobs'}`)
}
