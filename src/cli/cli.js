#!/usr/bin/env node


if (process.env.CRUNES_NO_TIMEOUT === '1') {
  const runIdx = process.argv.indexOf('run')
  if (runIdx !== -1 && process.argv[runIdx + 1]) {
    process.title = `crunes: ${process.argv[runIdx + 1]}`
  }
}
import { buildProgram } from './program.js'
import { hoistGlobalFlags } from './argv.js'
import { closestMatch } from '../shared/closest-match.js'
import { configure, fail, isVerbose } from '../shared/output.js'

const program = buildProgram()

// A reader that closes early (`crunes run x | head`) is not an error: stop writing and exit
// quietly, as other command-line tools do. Any other stdout error still surfaces.
process.stdout.on('error', (err) => {
  if (err.code === 'EPIPE') process.exit(0)
  throw err
})

process.on('uncaughtException', (err) => {
  console.error('[crunes] FATAL UNCAUGHT EXCEPTION:', err)
  process.exit(1)
})

process.on('unhandledRejection', (reason) => {
  console.error('[crunes] FATAL UNHANDLED REJECTION:', reason)
  process.exit(1)
})

process.argv = hoistGlobalFlags(process.argv)

/** Known before the command is, because a mistake in the call is told in the same way. */
function wantsJson(words) {
  const at = words.findLastIndex(word => word === '--format' || word.startsWith('--format='))
  return at !== -1 && (words[at] === '--format' ? words[at + 1] : words[at].slice(9)) === 'json'
}

// Commander resolves --help against the root program before it rejects an unknown
// command, so `crunes nosuch --help` printed the root help and exited 0 — which reads
// as "nosuch exists". Reject the unknown name first, whatever follows it.
// Global flags have already been hoisted to the front.
const VALUED_GLOBALS = new Set(['--cwd', '--ccd'])
let cmdIdx = 2
while (cmdIdx < process.argv.length && process.argv[cmdIdx].startsWith('-')) {
  const tok = process.argv[cmdIdx]
  cmdIdx += VALUED_GLOBALS.has(tok) ? 2 : 1
}
const globals = process.argv.slice(2, cmdIdx)
configure({
  plain: globals.includes('-p') || globals.includes('--plain'),
  verbose: globals.includes('--verbose'),
  json: !['run', 'repl'].includes(process.argv[cmdIdx]) && wantsJson(process.argv.slice(cmdIdx)),
})
if (cmdIdx < process.argv.length) {
  const name = process.argv[cmdIdx]
  const known = new Set(['help'])
  for (const c of program.commands) {
    known.add(c.name())
    for (const a of c.aliases()) known.add(a)
  }
  if (!known.has(name)) {
    const suggestion = closestMatch(name, [...known])
    fail(`unknown command '${name}'${suggestion ? `\n(Did you mean ${suggestion}?)` : ''}`, { status: 2, hint: 'crunes --help' })
  }
}

program.parseAsync(process.argv).catch(err => fail(isVerbose ? err.stack : err.message))
