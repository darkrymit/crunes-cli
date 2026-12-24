import { loadConfig, CONFIG_HINT } from '../../core/config.js'
import { CallDepthError, NoSectionError, PERMISSION_STATUS, RuneTimeoutError, ScriptExitError, TIMEOUT_STATUS, UsageError, USAGE_STATUS } from '../../core/errors.js'
import { runRune, describeConfigLayers, grantKey } from '../resolver.js'
import { denialFields, permissionHint } from './denial-hint.js'
import { errorText } from './error-text.js'
import { renderSection } from '../../shared/render.js'
import { output, isVerbose, isPlain } from '../../shared/output.js'
import { exitAfterRune } from '../../shared/exit.js'
import { isGlobMatch } from '../../shared/match.js'
import { statusOf } from '../../shared/section.js'
import { dropRecord, recordCall, recordFailure, recordStart } from '../../history/index.js'
import { closestMatch } from '../../shared/closest-match.js'

const VALID_FORMATS = new Set(['text', 'json', 'jsonl'])
const RUN_FLAGS = ['--format', '-s', '--section', '--cwd', '--ccd', '-p', '--plain', '-y', '--yes', '--verbose']

/** Where a run writes and how it ends: this process, or for a rune another rune called, its result. */
const PROCESS_IO = {
  out: text => process.stdout.write(text),
  err: text => process.stderr.write(text),
  report: (level, message) => output[level](message),
  exit: code => process.exit(code),
  exitAfterRune,
  exitLater: code => { process.exitCode = code },
}

/** `advice` is a longer explanation for people, printed in place of the hint. */
function emitError(io, format, { code, message, hint, advice, timing }) {
  io.report('error', `${message}${advice ?? ''}`)
  if (hint && !advice) io.err(`hint: ${hint}\n`)
  if (format === 'json' || format === 'jsonl') {
    io.out(JSON.stringify({
      type: 'error',
      code,
      message,
      ...(hint ? { hint } : {}),
      ...(timing && format === 'json' ? { timing } : {}),
    }) + '\n')
  }
}

/** Whole milliseconds since Node started, split where the rune took over. */
function timeSince(runeStarted) {
  const totalMs = Math.round(performance.now())
  const startMs = Math.round(runeStarted)
  return { totalMs, startMs, runeMs: totalMs - startMs }
}

const USAGE = {
  run: 'Usage: crunes run [--format text|json|jsonl] [-s s1,s2] [--time] <rune> [rune-args...]',
  repl: 'Usage: crunes repl [--format text|jsonl] [-s s1,s2] <rune> [rune-args...]',
}

/** The format a call asks for, read past any mistakes in it. What follows the rune key is the rune's. */
function requestedFormat(argv) {
  let format = process.env.CRUNES_FORMAT
  for (let i = 0; i < argv.length && argv[i].startsWith('-'); i++) {
    if (argv[i].startsWith('--format=')) format = argv[i].slice(9)
    else if (argv[i] === '--format') format = argv[++i]
    else if (argv[i] === '-s' || argv[i] === '--section') i++
  }
  return format
}

export function usageExit(message, argv = [], command = 'run') {
  const format = requestedFormat(argv)
  emitError(PROCESS_IO, format, { code: 'USAGE_ERROR', message })
  if (format !== 'json' && format !== 'jsonl') output.info(USAGE[command])
  process.exit(2)
}

export function parseRunArgs(argv, command = 'run') {
  const usageError = message => usageExit(message, argv, command)
  let format = process.env.CRUNES_FORMAT || 'text'
  let sections = null
  let time = false
  let i = 0

  while (i < argv.length) {
    const tok = argv[i]
    if (tok === '--format') {
      if (i + 1 >= argv.length) usageError('Missing value for --format')
      format = argv[i + 1]
      i += 2
    } else if (tok.startsWith('--format=')) {
      format = tok.slice(9)
      i++
    } else if (tok === '-s' || tok === '--section') {
      if (i + 1 >= argv.length) usageError(`Missing value for ${tok}`)
      sections = argv[i + 1].split(',').map(s => s.trim()).filter(Boolean)
      i += 2
    } else if (tok.startsWith('--section=')) {
      sections = tok.slice(10).split(',').map(s => s.trim()).filter(Boolean)
      i++
    } else if (tok.startsWith('-s=')) {
      sections = tok.slice(3).split(',').map(s => s.trim()).filter(Boolean)
      i++
    } else if (tok === '--time' && command === 'run') {
      time = true
      i++
    } else if (tok.startsWith('-')) {
      const suggestion = closestMatch(tok.split('=')[0], command === 'run' ? [...RUN_FLAGS, '--time'] : RUN_FLAGS)
      const hint = suggestion ? ` Did you mean "${suggestion}"?` : ''
      usageError(`Unknown option or misplaced flag: "${tok}".${hint}`)
    } else {
      break
    }
  }

  if (!VALID_FORMATS.has(format)) {
    usageError(`Invalid format "${format}". Expected: text, json, jsonl.`)
  }

  const key = argv[i] ?? null
  const runeArgs = argv.slice(i + 1)
  return { key, sections, runeArgs, format, ...(time && { time }) }
}

function writeSection(io, section) {
  const rendered = renderSection(section)
  if (rendered) io.out(`${rendered}\n\n`)
}

class CapturedExit extends Error {
  constructor(code) { super(`exit ${code}`); this.code = code }
}

/**
 * Run a sandboxed rune for another rune, inside this process. The result is what starting
 * `crunes run --format jsonl` would have given: the same text, sections and exit status.
 * `signal` stops it, and `callChain` holds the runes waiting for it.
 */
export async function runCaptured({ key, runeArgs, projectRoot, signal, callChain, caller }) {
  const ended = recordCall({ rune: key }, caller)
  let stdout = '', stderr = '', exitCode = 0, code
  const sections = []
  const io = {
    out: text => {
      stdout += text
      const event = JSON.parse(text)
      if (event.type === 'section') sections.push(event.section)
      if (event.type === 'error') code = event.code
    },
    err: text => { stderr += text },
    report: (level, message) => { stderr += `${level === 'error' ? '✗' : '⚠'} ${message}\n` },
    exit: code => { throw new CapturedExit(code) },
    exitAfterRune: code => { throw new CapturedExit(code) },
    exitLater: code => { exitCode = code },
  }
  try {
    await handler({ key, runeArgs, projectRoot, format: 'jsonl', io, nested: { signal, callChain, call: ended.call } })
  } catch (err) {
    if (!(err instanceof CapturedExit)) throw err
    exitCode = err.code
  }
  if (exitCode === 1 && sections.some(statusOf)) code ??= 'PROBLEMS'
  ended({ exit: exitCode, code })
  return { sections, stdout, stderr, exitCode, ok: exitCode === 0 }
}

export async function handler({
  key,
  sections: sectionFilter = null,
  runeArgs = [],
  format = process.env.CRUNES_FORMAT || 'text',
  projectRoot = process.cwd(),
  configRoot = projectRoot,
  time = false,
  io = PROCESS_IO,
  nested = null,
} = {}) {
  if (!VALID_FORMATS.has(format)) {
    emitError(io, format, {
      code: 'USAGE_ERROR',
      message: `Invalid format "${format}". Expected: text, json, jsonl.`,
    })
    io.exit(2)
  }

  if (!key) {
    emitError(io, format, {
      code: 'USAGE_ERROR',
      message: 'Missing required argument: <rune>',
      hint: 'crunes list',
    })
    io.exit(2)
  }

  let config
  try {
    config = loadConfig(configRoot)
  } catch (err) {
    emitError(io, format, {
      code: 'CONFIG_ERROR',
      message: `Config unreadable: ${err.message}`,
      hint: CONFIG_HINT,
    })
    io.exit(1)
  }

  const direct = format === 'text'
  const printedSections = new Set()
  const collectedSections = []
  const seenNames = new Set()
  // Whatever -s leaves out counts too.
  let status = 0
  const noteStatus = section => { status = Math.max(status, statusOf(section)) }
  let sections

  // What a called rune does is noted by runCaptured, in the entry of the run it is part of.
  const failed = (code, about) => { if (!nested) recordFailure(code, about) }
  if (!nested) recordStart(key, projectRoot)

  const runeStarted = performance.now()
  const timing = () => (time ? timeSince(runeStarted) : undefined)
  /** With `json` the times are part of the one document instead. */
  const printTime = () => {
    if (!time || format === 'json') return
    const took = timing()
    if (format === 'jsonl') io.out(JSON.stringify({ type: 'timing', rune: key, timing: took }) + '\n')
    else io.err(`time: ${took.totalMs} ms (starting crunes ${took.startMs} ms, ${key} ${took.runeMs} ms)\n`)
  }

  try {
    if (isVerbose) console.error(`[crunes:debug] Loading rune "${key}"`)

    sections = await runRune(projectRoot, config, key, runeArgs, {
      sections: sectionFilter,
      configDir: configRoot,
      instanceId: '1',
      direct,
      stdin: 'inherit',
      nested,
      runtime: { lifecycle: 'run', format, plain: !nested && isPlain(), isTTY: !nested && !!process.stdout.isTTY },
      onEvent(event) {
        const { type, level, message, meta, section, rune } = event
        if (type === 'section') {
          seenNames.add(section.name)
          noteStatus(section)
        }
        if (format === 'jsonl') {
          if (type === 'section') {
            if (sectionFilter && !isGlobMatch(section.name, sectionFilter)) return
            printedSections.add(section)
          }
          io.out(JSON.stringify({
            type,
            rune,
            ...(type === 'section' ? { instance: '1' } : {}),
            ...(level   != null ? { level }   : {}),
            ...(message != null ? { message } : {}),
            ...(meta    != null ? { meta }    : {}),
            ...(section != null ? { section } : {}),
          }) + '\n')
        } else if (type === 'section') {
          if (sectionFilter && !isGlobMatch(section.name, sectionFilter)) return
          printedSections.add(section)
          if (format === 'json') {
            collectedSections.push(section)
          } else {
            writeSection(io, section)
          }
        } else {
          const attrsStr = meta && Object.keys(meta).length > 0
            ? ' ' + Object.entries(meta).map(([k, v]) => `[${k}: ${v}]`).join(' ')
            : ''
          io.err(`${message ?? ''}${attrsStr}\n`)
        }
      },
    })

    if (isVerbose) console.error(`[crunes:debug] Rune "${key}" completed with ${sections?.length ?? 0} sections`)
  } catch (err) {
    if (err instanceof RuneTimeoutError) {
      failed('TIMEOUT', err)
      emitError(io, format, { code: 'TIMEOUT', message: err.message, timing: timing() })
      printTime()
      return io.exitAfterRune(TIMEOUT_STATUS)
    }
    if (err instanceof UsageError) {
      failed('USAGE_ERROR', err)
      emitError(io, format, { code: 'USAGE_ERROR', message: err.message, timing: timing() })
      printTime()
      return io.exitAfterRune(USAGE_STATUS)
    }
    const msg = errorText(err, projectRoot)
    const denied = { key: await grantKey(config, key), lifecycle: 'run', configLayers: describeConfigLayers(configRoot ?? projectRoot) }
    const denial = denialFields(err.message, denied)
    const code = err instanceof CallDepthError ? 'CALL_DEPTH' : err instanceof NoSectionError ? 'NO_SECTION' : denial?.code ?? 'RUN_FAILED'
    failed(code, err)
    emitError(io, format, {
      message: err instanceof NoSectionError ? msg : `Rune "${key}" failed: \n${msg}`,
      advice: permissionHint(err.message, denied),
      ...denial,
      code,
      timing: timing(),
    })
    printTime()
    return io.exitAfterRune(err instanceof ScriptExitError ? err.exitCode : denial ? PERMISSION_STATUS : 1)
  }

  if (sections?.directExitCode !== undefined) {
    printTime()
    return io.exit(sections.directExitCode)
  }

  if (!sections) {
    if (!nested) dropRecord()
    const { enumerateRunes } = await import('../enumerate.js')
    const keys = (await enumerateRunes(config)).map(e => e.key)
    // A plugin's rune may be typed without the plugin.
    const byShortName = new Map(keys.map(k => [k.slice(k.lastIndexOf(':') + 1), k]))
    const meant = closestMatch(key, keys) ?? byShortName.get(closestMatch(key, [...byShortName.keys()]))
    emitError(io, format, {
      code: 'UNKNOWN_RUNE',
      message: `Unknown key: "${key}".${meant ? ` Did you mean "${meant}"?` : ''} Available: ${keys.join(', ') || '(none)'}. Looked in: ${describeConfigLayers(configRoot ?? projectRoot)}.`,
      hint: 'crunes list',
    })
    io.exit(1)
  }

  const filtered = sectionFilter
    ? sections.filter(s => isGlobMatch(s.name, sectionFilter))
    : sections

  // A rune may return a section it already emitted, which is not printed again. Another section
  // that only shares its name is.
  const emitted = new Set([...printedSections].map(s => JSON.stringify(s)))
  for (const sect of filtered) {
    if (!emitted.has(JSON.stringify(sect))) {
      if (format === 'jsonl') {
        io.out(JSON.stringify({
          type: 'section',
          rune: key,
          instance: '1',
          section: sect,
        }) + '\n')
      } else if (format === 'json') {
        collectedSections.push(sect)
      } else {
        writeSection(io, sect)
      }
      printedSections.add(sect)
    }
  }

  sections.forEach(noteStatus)

  if (sectionFilter && printedSections.size === 0) {
    for (const sect of sections) seenNames.add(sect.name)
    if (seenNames.size > 0) {
      failed('NO_SECTION')
      emitError(io, format, { code: 'NO_SECTION', message: new NoSectionError(sectionFilter, seenNames).message, timing: timing() })
      printTime()
      return io.exitAfterRune(status || 1)
    }
  }

  if (format === 'json') {
    io.out(JSON.stringify({ rune: key, sections: collectedSections, timing: timing() }, null, 2) + '\n')
  }
  printTime()

  if (status) {
    failed(status === 2 ? 'USAGE_ERROR' : 'PROBLEMS')
    io.exitLater(status)
  }
}
