import { spawn } from 'node:child_process'
import { performance } from 'node:perf_hooks'
import chalk from 'chalk'
import { output } from '../../shared/output.js'

// What someone waiting at a prompt notices. Starting crunes is part of the wait, about 0.2 s of it.
const FAST_MS  = 500
const SLOW_MS  = 1500
const BAR_WIDTH = 10
const FORMATS = ['text', 'json']

function label(ms) {
  if (ms >= SLOW_MS) return 'slow'
  if (ms >= FAST_MS) return 'ok'
  return 'fast'
}

function colour(ms, text) {
  if (ms >= SLOW_MS) return chalk.red(text)
  if (ms >= FAST_MS) return chalk.yellow(text)
  return chalk.green(text)
}

function bar(ms) {
  const filled = Math.round(Math.min(ms / SLOW_MS, 1) * BAR_WIDTH)
  return '█'.repeat(filled) + '░'.repeat(BAR_WIDTH - filled)
}

function usageExit(message) {
  output.error(message)
  output.info('Usage: crunes bench [--runs <n>] [--warmup] [-s s1,s2] [--format text|json] <rune> [rune-args...]')
  process.exit(2)
}

export function parseBenchArgs(argv) {
  const opts = { key: null, runeArgs: [], runs: 1, warmup: false, sections: null, format: 'text' }
  let i = 0
  while (i < argv.length && argv[i].startsWith('-')) {
    const eq = argv[i].indexOf('=')
    const flag = eq === -1 ? argv[i] : argv[i].slice(0, eq)
    if (flag === '--warmup') { opts.warmup = true; i++; continue }
    if (!['--runs', '--format', '-s', '--section'].includes(flag)) usageExit(`Unknown option: "${flag}".`)
    const value = eq === -1 ? argv[i + 1] : argv[i].slice(eq + 1)
    if (value === undefined) usageExit(`Missing value for ${flag}`)
    if (flag === '--runs') opts.runs = Number(value)
    else if (flag === '--format') opts.format = value
    else opts.sections = value.split(',').map(s => s.trim()).filter(Boolean)
    i += eq === -1 ? 2 : 1
  }
  opts.key = argv[i] ?? null
  opts.runeArgs = argv.slice(i + 1)
  return opts
}

/** One run as a user starts it: a fresh crunes process, its output thrown away. */
function timeRun(args) {
  return new Promise((resolve, reject) => {
    const started = performance.now()
    const child = spawn(process.execPath, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true })
    let stderr = ''
    child.stderr.on('data', chunk => { stderr += chunk })
    child.on('error', reject)
    child.on('close', code => resolve({ ms: performance.now() - started, code, stderr: stderr.trim() }))
  })
}

export async function handler({
  key,
  runeArgs = [],
  runs = 1,
  warmup = false,
  sections = null,
  format = 'text',
  plain = false,
  projectRoot = process.cwd(),
  configRoot = projectRoot,
  cliPath = process.argv[1],
} = {}) {
  if (!key) usageExit('Missing required argument: <rune>')
  if (!Number.isInteger(runs) || runs < 1) usageExit('Invalid option: --runs must be a positive integer >= 1')
  if (!FORMATS.includes(format)) usageExit(`Invalid format "${format}". Expected: ${FORMATS.join(', ')}.`)

  const args = [
    cliPath, '-p', '--cwd', projectRoot, '--ccd', configRoot,
    'run', ...(sections ? ['-s', sections.join(',')] : []), key, ...runeArgs,
  ]
  const times = []
  for (let i = warmup ? -1 : 0; i < runs; i++) {
    const { ms, code, stderr } = await timeRun(args)
    if (code !== 0) {
      if (stderr) process.stderr.write(`${stderr}\n`)
      output.error(`Not measured: "${key}" ended with exit code ${code}.`)
      process.exit(1)
    }
    if (i >= 0) times.push(Math.round(ms))
  }

  const average = Math.round(times.reduce((a, b) => a + b, 0) / times.length)
  const [fastest, slowest] = [Math.min(...times), Math.max(...times)]
  const speed = label(average)

  if (format === 'json') {
    process.stdout.write(JSON.stringify({ rune: key, runs, averageMs: average, fastestMs: fastest, slowestMs: slowest, speed }, null, 2) + '\n')
  } else if (plain) {
    process.stdout.write(`${key}\t${average}\t${speed}\n`)
  } else {
    const range = runs > 1 ? chalk.dim(`  ${runs} runs, ${fastest} to ${slowest}ms`) : ''
    process.stdout.write(`${chalk.cyan(key)}  ${average}ms  ${colour(average, bar(average))}  ${colour(average, speed)}${range}\n`)
  }
}
