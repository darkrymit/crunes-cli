import path from 'node:path'
import { render } from '../../shared/render.js'
import { readHistory } from '../index.js'

const two = n => String(n).padStart(2, '0')

export function when(at) {
  const date = new Date(at)
  const day = d => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  const name = day(date) === day(new Date()) ? 'today' : day(date) === day(yesterday) ? 'yesterday' : day(date)
  return `${name} ${two(date.getHours())}:${two(date.getMinutes())}`
}

export function duration(ms) {
  if (ms === undefined) return 'unknown'
  if (ms < 1000) return `${ms} ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`
  const minutes = Math.round(ms / 60_000)
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

const WORDS = { FAILED: 'failed', KILLED: 'killed', CUT_OFF: 'cut off', TIMEOUT: 'timed out', PROBLEMS: 'found problems', USAGE_ERROR: 'wrong usage', RUN_FAILED: 'failed', START_FAILED: 'failed to start', CALL_DEPTH: 'called too deep', NO_SECTION: 'no such section' }

/** How a run, or one thing it waited for, ended. */
export function result({ state = 'done', exit, status, code, denied, job, calls, moreCalls, limitMs }) {
  const called = calls?.filter(c => c.rune).length
  const said = state !== 'done' ? (state === 'unfinished' ? 'never finished' : state)
    : exit === 0 || (status < 400 && !code) ? 'ok'
    : code === 'PERMISSION_DENIED' ? `denied${denied ? ` ${denied}` : ''}`
    : limitMs ? `timed out after ${duration(limitMs)}`
    : WORDS[code] ?? (exit !== undefined ? `exit ${exit}` : code ?? (status ? `status ${status}` : 'not finished'))
  return [said, ...(job ? ['job'] : []), ...(called ? [`${called}${moreCalls ? '+' : ''} call${called === 1 ? '' : 's'}`] : [])].join(', ')
}

/** A rune with the commands and options it was given, without their values. */
export const shownRune = ({ rune, use = [] }) => [rune, ...use].join(' ')

export const shownTime = run => duration(run.state === 'running' ? Date.now() - Date.parse(run.at) : run.ms)

export async function handler({ rune = null, projectRoot, all = false, failed = false, slow = false, limit = 20, format = 'text' }) {
  const runs = await readHistory({ cwd: all ? null : projectRoot, rune, failed, slow, limit })
  if (format === 'json') {
    process.stdout.write(JSON.stringify(runs, null, 2) + '\n')
    return
  }
  if (runs.length === 0) {
    const filtered = rune || failed
    console.log(`No ${filtered ? 'such ' : ''}runs recorded${all ? '' : ' in this folder. See every folder with: crunes history list --all'}`)
    return
  }
  console.log(render({
    type: 'table',
    columns: ['When', 'Rune', 'Result', 'Time', 'Id', ...(all ? ['Folder'] : [])],
    rows: runs.map(r => [when(r.at), r.repl ? `${r.rune} (repl)` : shownRune(r), result(r), shownTime(r), r.pid, ...(all ? [path.resolve(r.cwd)] : [])]),
  }))
}
