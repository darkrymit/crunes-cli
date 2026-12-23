import { render } from '../../shared/render.js'
import { output } from '../../shared/output.js'
import { readHistory } from '../index.js'
import { duration, result, shownRune, shownTime } from './list.js'

const what = call => call.run ?? (call.http ? `${call.http} (web)` : `${shownRune(call)} (rune)`)

/** The calls with what each called rune waited for below it, and how deep that is. */
function nested(calls, parent, depth = 0) {
  return calls.flatMap((call, i) => (call.in === parent ? [{ call, depth }, ...nested(calls, i, depth + 1)] : []))
}

export async function handler({ id, format = 'text' }) {
  // A process id is used again some day; the latest run with it is the one just seen in the list.
  const [run] = await readHistory({ pid: id, limit: 1 })
  if (!run) {
    output.error(`No run "${id}" in the history. See: crunes history --all`)
    process.exit(1)
  }
  if (format === 'json') {
    process.stdout.write(JSON.stringify(run, null, 2) + '\n')
    return
  }
  const { calls, moreCalls, files, ...own } = run
  console.log(render({
    type: 'kv',
    pairs: [
      ['Rune', shownRune(run)], ['Started', new Date(run.at).toLocaleString()], ['Folder', run.cwd],
      ['Result', result(own)], ['Time', `${shownTime(run)}${run.startMs && run.state !== 'unfinished' ? `, of which ${duration(run.startMs)} starting crunes` : ''}`],
      ...(files ? [['Files', `${files.n} access${files.n === 1 ? '' : 'es'}, ${duration(files.ms)}`]] : []),
      ...(run.parent ? [['Called by', run.parent]] : []),
    ],
  }))
  if (calls) console.log(`\n${render({ type: 'table', columns: ['What it ran', 'Result', 'Started after', 'Took'], rows: nested(calls).map(({ call: c, depth }) => ['  '.repeat(depth) + what(c), result(c), duration(c.from), duration(c.ms ?? run.ms - c.from)]) })}`)
  if (moreCalls) console.log(`and ${moreCalls} more`)
}
