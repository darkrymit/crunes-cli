import readline from 'node:readline'
import { exitAfterRune } from '../../shared/exit.js'
import { isGlobMatch } from '../../shared/match.js'
import { loadConfig, CONFIG_HINT } from '../../core/config.js'
import { renderSection } from '../../shared/render.js'
import { output, isPlain } from '../../shared/output.js'
import { parseArgs } from '../api/args-parser.js'
import { parseRunArgs, usageExit } from './run.js'
import { enterCall } from '../call-chain.js'
import { denialFields, permissionHint } from './denial-hint.js'
import { errorText } from './error-text.js'
import { describeConfigLayers } from '../resolver.js'
import { PERMISSION_STATUS } from '../../core/errors.js'
import { recordFailure, recordStart } from '../../history/index.js'
import { tailStdin } from '../../job/stdin-tail.js'

export function parseReplReturn(value) {
  if (value === undefined || value === null) return { type: 'continue', prompt: null }
  if (typeof value === 'string') return { type: 'continue', prompt: value }
  if (value && typeof value === 'object') {
    if (value.type === 'done') return { type: 'done', message: value.message ?? null }
    if (value.type === 'prompt') return { type: 'continue', prompt: value.value ?? null }
  }
  return { type: 'continue', prompt: null }
}

export const BUILTIN_SLASH_COMMANDS = [
  { name: 'help',  description: 'Show available commands' },
  { name: 'clear', description: 'Clear the screen' },
  { name: 'exit',  description: 'End the session' },
]

/** Give up on an input after `ms`, saying that this is why. Returns a function that calls it off. */
export function limitInput(controller, ms) {
  if (!(ms > 0)) return () => {}
  const timer = setTimeout(() => {
    const err = new Error(`Input timed out after ${ms / 1000}s`)
    err.name = 'TimeoutError'
    controller.abort(err)
  }, ms)
  return () => clearTimeout(timer)
}

const VALID_INPUT_TYPES = new Set(['line', 'interrupt', 'eof', 'command'])

export function parseJsonlInputLine(text) {
  if (!text) return null
  let parsed
  try { parsed = JSON.parse(text) } catch { return null }
  if (!parsed || !VALID_INPUT_TYPES.has(parsed.type)) return null
  return parsed
}

export function parseSlashCommand(line, requireSlash = true) {
  const trimmed = line.trim()
  if (requireSlash && !trimmed.startsWith('/')) return null
  const raw = trimmed.startsWith('/') ? trimmed.slice(1) : trimmed
  const spaceIdx = raw.indexOf(' ')
  const name = spaceIdx === -1 ? raw : raw.slice(0, spaceIdx)
  const rest  = spaceIdx === -1 ? '' : raw.slice(spaceIdx + 1).trim()
  if (!name) return null
  return { name, rest }
}

export function buildCommandHelp(cmdName, commandsSchema) {
  const cmd = commandsSchema?.commands?.find(c => c.name === cmdName)
  if (!cmd) return `Unknown command: /${cmdName}`
  const lines = [`/${cmd.name}${cmd.description ? ` — ${cmd.description}` : ''}`]
  if (cmd.positionals?.length) {
    lines.push('Positionals:')
    for (const p of cmd.positionals) lines.push(`  ${p.spec}  ${p.description ?? ''}`)
  }
  if (cmd.options?.length) {
    lines.push('Options:')
    for (const o of cmd.options) lines.push(`  ${o.flags}  ${o.description ?? ''}`)
  }
  if (cmd.examples?.length) {
    lines.push('Examples:')
    for (const ex of cmd.examples) lines.push(`  ${ex.usage}${ex.description ? `  # ${ex.description}` : ''}`)
  }
  return lines.join('\n')
}

export function resolveCommandEvent(event, commandsSchema) {
  if (event.type !== 'command') return event
  if (event.args && typeof event.args === 'object') {
    const args = { ...event.args }
    if (event.name && !args.$command) args.$command = event.name
    if (!args.$command) args.$command = ''
    if (!args.$commands) args.$commands = args.$command ? [args.$command] : []
    return { type: 'command', args }
  }
  if (typeof event.text === 'string') {
    const slash = parseSlashCommand(event.text, false)
    if (!slash) return { type: 'command', args: { $command: '', $commands: [], _: [], $rest: [], $raw: [] } }
    if (slash.name === 'exit') return { type: 'eof', text: '' }
    if (commandsSchema?.commands?.some(c => c.name === slash.name)) {
      const cmdSchema = {
        commands: commandsSchema.commands,
        options: [], positionals: [], examples: [],
      }
      const cmdTokens = slash.rest ? [slash.name, ...slash.rest.split(/\s+/)] : [slash.name]
      const parsedCmdArgs = parseArgs(cmdTokens, cmdSchema)
      return { type: 'command', args: parsedCmdArgs }
    }
    const cmdTokens = slash.rest ? [slash.name, ...slash.rest.split(/\s+/)] : [slash.name]
    const parsedCmdArgs = parseArgs(cmdTokens, null)
    parsedCmdArgs.$command = slash.name
    parsedCmdArgs.$commands = [slash.name]
    return { type: 'command', args: parsedCmdArgs }
  }
  if (typeof event.name === 'string') {
    return {
      type: 'command',
      args: { $command: event.name, $commands: [event.name], _: [], $rest: [], $raw: [event.name] }
    }
  }
  return event
}

export function parseReplArgs(argv) {
  const parsed = parseRunArgs(argv, 'repl')
  const own = argv.slice(0, argv.length - parsed.runeArgs.length)
  // CRUNES_FORMAT is a default for runs; only asking for json here is a mistake.
  if (parsed.format === 'json' && !own.some(tok => tok.startsWith('--format'))) return { ...parsed, format: 'text' }
  if (parsed.format === 'json') {
    usageExit('A REPL has no "json" format, because its output does not end with one document. Use --format jsonl.', argv, 'repl')
  }
  return parsed
}

function isFatalIsolateError(err) {
  const msg = String(err?.message ?? '')
  return /isolate is disposed|memory limit|out of memory/i.test(msg)
}

export async function handler({
  key,
  runeArgs = [],
  sections: sectionFilter = null,
  format = 'text',
  projectRoot = process.cwd(),
  configRoot = projectRoot,
}) {
  if (!key) {
    usageExit('Missing required argument: <rune>', ['--format', format], 'repl')
  }

  let config
  try {
    config = loadConfig(configRoot)
  } catch (err) {
    output.error(`Config unreadable: ${err.message}`)
    output.info(CONFIG_HINT)
    process.exit(1)
  }

  const { resolveRuneEntry, grantKey } = await import('../resolver.js')
  let runeEntry
  try {
    enterCall(key)
    runeEntry = await resolveRuneEntry(projectRoot, config, key, configRoot)
  } catch (err) {
    output.error(`Cannot start a REPL for "${key}": ${err.message}`)
    process.exit(1)
  }

  const allowKey = await grantKey(config, key)
  const instanceId = '1'
  const jsonlMode = format === 'jsonl'
  const inputTimeoutMs = (runeEntry.timeout ?? 0) * 1000
  let activeId = null
  // The terminal interface owns the screen: anything written around it is drawn over.
  let screen = null

  function onEvent(event) {
    const { type, message, section, rune, instanceId: iid, level, meta } = event
    if (jsonlMode) {
      if (type === 'section' && sectionFilter && !isGlobMatch(section.name, sectionFilter)) return
      process.stdout.write(JSON.stringify({
        type, rune, instance: iid,
        ...(activeId != null ? { id: activeId } : {}),
        ...(message  != null ? { message }  : {}),
        ...(section  != null ? { section }  : {}),
        ...(level    != null ? { level }    : {}),
        ...(meta     != null ? { meta }     : {}),
      }) + '\n')
    } else if (type === 'section') {
      if (!sectionFilter || isGlobMatch(section.name, sectionFilter)) {
        if (screen) {
          screen.section(section)
        } else {
          const rendered = renderSection(section)
          if (rendered) process.stdout.write(rendered + '\n\n')
        }
      }
    } else if (type === 'log') {
      if (screen) screen.log(message)
      else process.stderr.write(message + '\n')
    }
  }

  // The isolate's timers do not hold Node open. Once piped input has ended, nothing else would either,
  // and crunes would leave in the middle of an input. This does until the session is closed.
  const keepAlive = setInterval(() => {}, 2 ** 30)
  recordStart(key, projectRoot, { repl: true })

  let session
  try {
    session = await runeEntry.createReplSession(runeArgs, {
      onEvent,
      instanceId,
      runtime: { lifecycle: 'repl', format, plain: isPlain(), isTTY: !!process.stdout.isTTY },
    })
  } catch (err) {
    const msg = errorText(err, projectRoot)
    const hint = permissionHint(err.message, {
      key: allowKey, lifecycle: 'repl', configLayers: describeConfigLayers(configRoot),
    })
    const denial = denialFields(err.message, { key: allowKey, lifecycle: 'repl' })
    recordFailure(denial?.code ?? 'START_FAILED', err)
    output.error(`Failed to start REPL for "${key}": ${msg}${hint ?? ''}`)
    if (jsonlMode) {
      process.stdout.write(JSON.stringify({
        type: 'error',
        rune: key,
        instance: instanceId,
        code: 'START_FAILED',
        message: msg,
        ...denial,
      }) + '\n')
    }
    clearInterval(keepAlive)
    return exitAfterRune(denial ? PERMISSION_STATUS : 1)
  }

  function buildHelpText() {
    const lines = ['Built-in commands:']
    for (const cmd of BUILTIN_SLASH_COMMANDS) {
      lines.push(`  /${cmd.name.padEnd(8)} ${cmd.description}`)
    }
    if (session.commandsSchema?.commands?.length) {
      lines.push('Rune commands:')
      for (const cmd of session.commandsSchema.commands) {
        lines.push(`  /${cmd.name.padEnd(8)} ${cmd.description ?? ''}`)
      }
    }
    lines.push('Press Ctrl+D or return { type: "done" } from inputRepl() to exit.')
    return lines.join('\n')
  }

  // An input that was given up on may still be waiting on a command or a request, which would
  // keep crunes open long after the session has ended.
  let abandoned = false
  let closing = null
  const closeSession = () => closing ??= (async () => {
    abandoned = session.hasUnfinishedInput?.() ?? false
    await session.dispose().catch(() => {})
    clearInterval(keepAlive)
  })()
  const leave = async () => {
    await closeSession()
    if (!abandoned) return
    exitAfterRune(process.exitCode ?? 0)
  }

  // Interactive TTY front end (pi-tui) — never loaded when piped or in jsonl mode.
  if (process.stdin.isTTY && !jsonlMode && !process.env.CRUNES_STDIN_LOG) {
    const { runTuiRepl } = await import('./repl-tui.js')
    await runTuiRepl({
      key,
      allowKey,
      session,
      closeSession,
      inputTimeoutMs,
      sectionFilter,
      configRoot,
      projectRoot,
      buildHelpText,
      setScreen: (writers) => { screen = writers },
    })
    await leave()
    return
  }

  if (jsonlMode) {
    process.stdout.write(JSON.stringify({ type: 'session-start', rune: key, instance: instanceId }) + '\n')
  }

  if (session.banner) {
    if (jsonlMode) {
      process.stdout.write(JSON.stringify({ type: 'banner', rune: key, instance: instanceId, message: session.banner }) + '\n')
    } else {
      process.stderr.write(session.banner + '\n')
    }
  }

  let sessionEnded = false
  let activeController = null
  let eofResolve = null
  const eofPromise = new Promise(resolve => { eofResolve = resolve })
  let rl = null

  async function endSession(message, reason) {
    if (sessionEnded) return
    sessionEnded = true
    if (jsonlMode) {
      process.stdout.write(JSON.stringify({
        type: 'session-end',
        rune: key,
        instance: instanceId,
        ...(message ? { message } : {}),
        ...(reason ? { reason } : {}),
      }) + '\n')
    } else if (message) {
      process.stderr.write(message + '\n')
    }
    rl?.close()
    await closeSession()
    eofResolve()
  }

  let queue = Promise.resolve()
  function enqueue(fn) {
    queue = queue.then(fn)
  }

  async function handleInputEvent(event, id = null) {
    if (sessionEnded) return
    activeId = id
    const controller = new AbortController()
    activeController = controller
    const clearLimit = limitInput(controller, inputTimeoutMs)

    let result
    try {
      result = await session.step(event, { signal: controller.signal })
    } catch (err) {
      if (sessionEnded) return
      const msg = errorText(err, projectRoot)
      const fatal = isFatalIsolateError(err)
      if (jsonlMode) {
        process.stdout.write(JSON.stringify({
          type: 'error',
          rune: key,
          instance: instanceId,
          ...(id != null ? { id } : {}),
          code: { AbortError: 'INTERRUPTED', TimeoutError: 'TIMEOUT' }[err?.name] ?? 'STEP_ERROR',
          message: msg,
          ...denialFields(err.message, { key: allowKey, lifecycle: 'repl' }),
        }) + '\n')
      } else {
        const hint = permissionHint(err.message, {
          key: allowKey, lifecycle: 'repl', configLayers: describeConfigLayers(configRoot),
        })
        process.stderr.write(`Error: ${msg}${hint ?? ''}\n`)
      }
      if (fatal) await endSession('Fatal isolate error', 'fatal')
      return
    } finally {
      clearLimit()
      if (activeController === controller) activeController = null
      activeId = null
    }

    const signal = parseReplReturn(result)
    if (signal.type === 'done') {
      if (jsonlMode) {
        process.stdout.write(JSON.stringify({ type: 'done', ...(id != null ? { id } : {}) }) + '\n')
      }
      await endSession(signal.message)
      return
    }
    if (jsonlMode) {
      process.stdout.write(JSON.stringify({ type: 'done', ...(id != null ? { id } : {}) }) + '\n')
    }
  }

  function dispatchLine(text) {
    if (jsonlMode) {
      const event = parseJsonlInputLine(text)
      if (!event) {
        process.stdout.write(JSON.stringify({
          type: 'error',
          rune: key,
          instance: instanceId,
          code: 'INVALID_INPUT',
          message: `Invalid JSONL input: ${text}`,
        }) + '\n')
        return
      }
      if (event.type === 'interrupt' && activeController) {
        activeController.abort()
        return
      }
      enqueue(async () => {
        if (sessionEnded) return
        const resolved = resolveCommandEvent(event, session.commandsSchema)
        await handleInputEvent(resolved, event.id ?? null)
      })
      return
    }

    enqueue(async () => {
      if (sessionEnded) return
      const slash = parseSlashCommand(text)
      if (slash) {
        if (slash.name === 'exit') {
          await handleInputEvent({ type: 'eof', text: '' })
          return
        }
        if (slash.name === 'help') {
          process.stderr.write((slash.rest ? buildCommandHelp(slash.rest, session.commandsSchema) : buildHelpText()) + '\n')
          return
        }
        if (session.commandsSchema?.commands?.some(c => c.name === slash.name)) {
          const cmdSchema = {
            commands: session.commandsSchema.commands,
            options: [], positionals: [], examples: [],
          }
          const cmdTokens = slash.rest ? [slash.name, ...slash.rest.split(/\s+/)] : [slash.name]
          await handleInputEvent({ type: 'command', args: parseArgs(cmdTokens, cmdSchema) })
          return
        }
        process.stderr.write(`Unknown command: /${slash.name}\n`)
        return
      }
      await handleInputEvent({ type: 'line', text })
    })
  }

  const stdinLogPath = process.env.CRUNES_STDIN_LOG
  if (stdinLogPath) {
    const tail = tailStdin(stdinLogPath, {
      onLine: dispatchLine,
      onEof: () => {
        enqueue(async () => {
          if (!sessionEnded) await handleInputEvent({ type: 'eof', text: '' })
          eofResolve()
        })
      },
    })
    eofPromise.then(() => { tail.stop() })
    await eofPromise
    await queue
    await leave()
    return
  }

  rl = readline.createInterface({
    input: process.stdin,
    output: process.stderr,
    terminal: false,
    historySize: 0,
  })

  rl.on('line', dispatchLine)
  rl.on('close', () => {
    queue.then(async () => {
      if (!sessionEnded) {
        await handleInputEvent({ type: 'eof', text: '' })
      }
      eofResolve()
    })
  })

  await eofPromise
  await queue
  await leave()
}
