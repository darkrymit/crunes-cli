import { output } from '../../shared/output.js'
import { clearHistory } from '../index.js'

export async function handler() {
  const removed = clearHistory()
  output.success(`Removed ${removed} ${removed === 1 ? 'entry' : 'entries'} from the history`)
}
