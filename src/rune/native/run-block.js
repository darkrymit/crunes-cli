import { statSync } from 'node:fs'
import { basename, isAbsolute, join, relative, resolve } from 'node:path'
import { computeEffectivePermissions } from '../permissions/permissions.js'
import { warnPermissionMistakes } from '../permissions/grant-advice.js'
import { expandArgv, expandText, expandVars } from '../../core/placeholders.js'
import { runBlocks } from '../../core/rune-entry.js'
import { parseArgs } from '../api/args-parser.js'
import { formatRuneIndex, formatCommandPage, selectNode } from '../../docs/help-render.js'
import { renderSection } from '../../shared/render.js'
import { childEnv, withCall } from '../call-chain.js'
import { checkedSection, statusOf } from '../../shared/section.js'
import { recordCall, recordUse } from '../../history/index.js'
import { NoSectionError, RuneTimeoutError, ScriptExitError, TIMEOUT_STATUS, UsageError } from '../../core/errors.js'
import { LAYER } from '../../core/config.js'
import { isGlobMatch } from '../../shared/match.js'
import { getLocalBase } from '../../store/index.js'
import { isPathCommand, runtimeOf, resolveInterpreter } from './runtime.js'
import { spawnNative } from './spawn.js'
import { startOf } from './program.js'
import { isInlineSchema, normaliseJsonSchema, loadJsonSchema, validateParsed, mapToArgv, undeclaredArgs, assertCommand, ownRunOf } from './schema.js'

/** A block written as a string is shorthand for { command }. */
export function normaliseBlock(block) {
  if (block == null) return null
  return typeof block === 'string' ? { command: block } : block
}

/** A path command resolves against the config directory; a bare program name is left for PATH. */
export function resolveCommand(command, configDir) {
  if (!command) return null
  return isPathCommand(command) && !isAbsolute(command) ? join(configDir, command) : command
}

/** Flat block grants ({ allow, deny }) in the lifecycle-scoped shape the permission engine reads. */
function blockGrants(block, vars, lifecycle = 'run') {
  return computeEffectivePermissions({ [lifecycle]: block?.permissions ?? {} }, undefined, lifecycle, vars)
}

/**
 * The project whose own tools a rune may use. A rune of the global config runs in any folder, and
 * a downloaded one must not slip it a program named git.
 */
export const toolsOf = (entry, ...projectDirs) => (['project', 'local'].includes(entry[LAYER]) ? projectDirs : [])

/** The runtime of a rune that starts several programs, or none but those of its commands. */
export const SEVERAL = 'several'

/** Everything a caller needs to know about how a run-block rune executes. */
export function describeRunBlock(entry, configDir) {
  const several = entry.run == null || Array.isArray(entry.run)
  const run = several ? { pass: 'mapped' } : normaliseBlock(entry.run)
  const inline = isInlineSchema(entry.args) ? entry.args : null
  const args = inline ? null : normaliseBlock(entry.args)
  const command = resolveCommand(run.command, configDir)
  // An args handler is always a file — a schema module or a .json schema — never a program.
  const argsFile = args ? (isAbsolute(args.command) ? args.command : join(configDir, args.command)) : null
  return {
    command,
    argv: run.argv ?? [],
    runtime: several ? SEVERAL : runtimeOf(command),
    output: run.output ?? 'text',
    pass: run.pass ?? 'raw',
    timeout: run.timeout ?? null,
    permissions: run.permissions,
    argsInline: inline,
    argsModule: argsFile,
    argsPermissions: args?.permissions,
  }
}

/**
 * The schema a native run block is documented and parsed with, or null without an args block:
 * written inline, read from a .json file, or built by a *.rune.js module in the isolate.
 */
export async function getRunBlockSchema(desc, projectDir, { vars = {}, runeKey = null, signal = null } = {}) {
  if (desc.argsInline) return normaliseJsonSchema(desc.argsInline, `runes["${runeKey}"].args`, { ownRuns: true })
  // Which of several programs would an argument be for? So such a rune takes none.
  if (!desc.argsModule) return desc.runtime === SEVERAL ? normaliseJsonSchema({}) : null
  if (/\.json$/i.test(desc.argsModule)) {
    return loadJsonSchema(desc.argsModule, relative(projectDir, desc.argsModule).replace(/\\/g, '/') || desc.argsModule)
  }
  const { getArgsSchema } = await import('../isolation/runner.js')
  return getArgsSchema(desc.argsModule, blockGrants({ permissions: desc.argsPermissions }, vars), projectDir, { vars, signal })
}

/**
 * A line of structured output: a section event in the shape crunes prints with --format jsonl,
 * a log event, or anything else — which is plain text.
 */
export function parseOutputLine(line) {
  if (!line.startsWith('{')) return { text: line }
  let event
  try { event = JSON.parse(line) } catch { return { text: line } }
  const sec = event?.section
  if (event?.type === 'section' && sec && typeof sec.name === 'string' && sec.data && typeof sec.data === 'object') {
    return { section: { name: sec.name, ...(sec.title && { title: sec.title }), attrs: sec.attrs ?? {}, data: sec.data } }
  }
  if (event?.type === 'log' && typeof event.message === 'string') return { log: event }
  return { text: line }
}

function helpText(schema, parsed, key) {
  const commands = parsed.$commands ?? []
  if (commands.length > 0) {
    const sel = selectNode(schema, commands)
    if (sel.node) return formatCommandPage(sel.node, { key, lifecycle: 'run', path: sel.matchedPath })
  }
  return formatRuneIndex(schema, { key, lifecycle: 'run' })
}

function wantsHelp(rawArgs) {
  const end = rawArgs.indexOf('--')
  return (end === -1 ? rawArgs : rawArgs.slice(0, end)).includes('--help')
}

/**
 * Run a rune declared with a run block.
 *
 * An isolate module runs exactly as a path rune does. A native handler is spawned:
 * directly when opts.direct (the single-invocation case), captured otherwise.
 * Returns the isolate's result, { directExitCode } for a direct native run, or a string
 * (the captured standard output, or help text) for a captured one.
 */
export async function runRunBlock({ dir, key, args, entry, opts = {}, configDir, callChain, instanceId, extraEnv = {} }) {
  const desc = describeRunBlock(entry, configDir)
  const where = `runes["${key}"]`
  const vars = expandVars(entry.vars, { where })
  const fixedArgs = expandArgv(desc.argv, { vars, where })
  let callArgs = [...fixedArgs, ...args]

  if (desc.runtime === 'isolate') {
    const { runRuneInIsolate } = await import('../isolation/runner.js')
    const effective = blockGrants(desc, vars)
    await warnPermissionMistakes(effective, `${where}.run.permissions`)
    return runRuneInIsolate(desc.command, effective, callArgs, dir, {
      callChain,
      sections: opts.sections ?? null,
      vars,
      lifecycle: 'run',
      runeKey: key,
      onEvent: opts.onEvent ?? null,
      instanceId,
      runtime: opts.runtime ?? null,
      nested: opts.nested ?? null,
      nodeModulesDir: join(getLocalBase(configDir), 'node_modules'),
      pluginDeps: null,
      configDir,
      ...(desc.timeout != null && { isolateTimeoutMs: desc.timeout * 1000 }),
    })
  }

  const direct = opts.direct === true
  const schema = await getRunBlockSchema(desc, dir, { vars, runeKey: key })
  let parsed = null
  let own = null
  let name = key
  if (schema) {
    parsed = parseArgs(args, schema)
    name = [key, ...parsed.$commands].join(' ')
    recordUse(args, parsed, schema, opts.nested?.call)
    if (parsed.$rest.length) assertCommand(schema, parsed, key)
    if (wantsHelp(args)) {
      const text = helpText(schema, parsed, key)
      if (!direct) return text
      process.stdout.write(text + '\n')
      return { directExitCode: 0 }
    }
    own = ownRunOf(schema, parsed)
    const mapped = own !== null || desc.pass === 'mapped'
    if (mapped) {
      assertCommand(schema, parsed, key, { always: entry.run == null })
      const undeclared = undeclaredArgs(schema, parsed, args)
      if (undeclared.length) {
        throw new UsageError(`Invalid arguments for "${key}":\n  ${undeclared.join('\n  ')}\nRun \`crunes run ${name} --help\` for usage.`)
      }
    }
    validateParsed(schema, parsed, key)
    // Mapped: the schema is the rune's whole surface. Nothing it does not declare reaches the
    // program, and what it does declare is rewritten into the program's own arguments.
    if (mapped) {
      callArgs = [...(own ? [] : fixedArgs), ...mapToArgv(schema, parsed)]
    }
  }

  const env = {
    ...childEnv(callChain ?? withCall(key)),
    CRUNES_PROJECT_ROOT: dir,
    CRUNES_RUNE_KEY: key,
    CRUNES_LIFECYCLE: 'run',
    ...(parsed ? { CRUNES_ARGS: JSON.stringify(parsed) } : {}),
    CRUNES_VARS: JSON.stringify(vars),
    ...extraEnv,
  }
  // Do not leak an outer crunes invocation's CRUNES_ARGS into a schema-less child script rune.
  if (!parsed && !('CRUNES_ARGS' in (extraEnv ?? {}))) delete env.CRUNES_ARGS

  const call = { dir, key, where, vars, env, entry, configDir, opts, direct, instanceId }
  const blocks = runBlocks(own ?? entry.run)
  if (blocks.length === 1) {
    const [block] = blocks
    const argvIsIn = !own && desc.runtime !== SEVERAL // fixedArgs are those of the rune's one program
    return startBlock(block, argvIsIn ? callArgs : [...expandArgv(block.argv, { vars, where }), ...callArgs], call)
  }
  return startAll(blocks, name, call)
}

/** Start several programs one after the other, up to the first that fails. */
async function startAll(blocks, name, call) {
  const { key, where, vars, direct, instanceId, opts } = call
  const sections = []
  for (const [i, block] of blocks.entries()) {
    const program = basename(block.command)
    const stoppedAt = `"${name}" stopped at ${i + 1} of ${blocks.length}: ${program}`
    const ended = recordCall({ run: program })
    let result
    try {
      result = await startBlock(block, expandArgv(block.argv, { vars, where }), call)
    } catch (err) {
      ended(err instanceof RuneTimeoutError ? { exit: TIMEOUT_STATUS, code: 'TIMEOUT' } : err instanceof ScriptExitError ? { exit: err.exitCode } : { code: 'START_FAILED' })
      err.message = err instanceof ScriptExitError ? `${stoppedAt} (exit ${err.exitCode}).` : `${err.message}\n${stoppedAt}`
      throw err
    }
    ended({ exit: direct ? result.directExitCode : 0 })
    if (direct) {
      if (result.directExitCode === 0) continue
      process.stderr.write(`[crunes] ${stoppedAt} (exit ${result.directExitCode})\n`)
      return result
    }
    const section = { name: i === 0 ? 'output' : `output-${i + 1}`, attrs: {}, data: { type: 'markdown', content: result } }
    sections.push(section)
    // At once, so that what succeeded is seen also when a later one fails.
    opts.onEvent?.({ type: 'section', section, instanceId, rune: key })
  }
  return direct ? { directExitCode: 0 } : sections
}

/** The folder a program starts in. */
function folderOf(block, { dir, where, vars }) {
  if (block.cwd === undefined) return dir
  const folder = resolve(dir, expandText(block.cwd, { vars, where: `${where}.run.cwd` }))
  if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`${where}.run.cwd — there is no folder ${folder}`)
  return folder
}

/** The environment with a block's own variables. Windows does not tell Path from PATH. */
function envOf(block, { env, where, vars }) {
  if (block.env === undefined) return env
  const added = Object.fromEntries(Object.entries(block.env).map(([name, value]) => [name, expandText(value, { vars, where: `${where}.run.env["${name}"]` })]))
  const same = process.platform === 'win32' ? name => name.toUpperCase() : name => name
  const replaced = new Set(Object.keys(added).map(same))
  return { ...Object.fromEntries(Object.entries(env).filter(([name]) => !replaced.has(same(name)))), ...added }
}

/** Start one script or program. Returns what runRunBlock does. */
async function startBlock(block, args, call) {
  const { dir, key, entry, configDir, opts, direct, instanceId } = call
  const command = resolveCommand(block.command, configDir)
  const runtime = runtimeOf(command)
  const structured = block.output === 'sections'
  if (direct && opts.sections && !structured) {
    throw new Error(
      `A section filter cannot apply to "${key}": it is a script rune run on its own, so crunes does not capture its output. ` +
      `Add --format json or jsonl to filter its result.`
    )
  }

  const cwd = folderOf(block, call)

  const interpreter = resolveInterpreter(runtime, dir)
  const start = interpreter
    ? { command: interpreter.command, args: [...interpreter.args, command, ...args], options: {} }
    : startOf(command, args, { projectDirs: toolsOf(entry, ...new Set([cwd, dir])) })

  const shown = isPathCommand(command) ? relative(dir, command) || command : command
  const spawnOpts = { key, file: shown, start, env: envOf(block, call), cwd, direct, stdin: opts.stdin ?? 'inherit', timeoutMs: block.timeout != null ? block.timeout * 1000 : null }

  if (!structured) {
    const result = await spawnNative(spawnOpts)
    return direct ? { directExitCode: result.exitCode } : result.stdout
  }

  // Structured output: each section line becomes a section as soon as it is printed;
  // any other line is plain text, kept in order around them.
  const sections = []
  const text = []
  // The script runs on after printing a section that cannot be shown; the rune fails once it ends.
  let wrongSection = null
  const names = []
  let matched = false
  let status = 0
  const wanted = sec => !opts.sections || isGlobMatch(sec.name, opts.sections)
  const onLine = line => {
    const parsedLine = parseOutputLine(line)
    if (parsedLine.log) {
      // Run alone, a log line is the script's own; framed, it is labelled like any rune's.
      const { level = 'log', message, meta } = parsedLine.log
      if (direct) process.stderr.write(`${message}\n`)
      else opts.onEvent?.({ type: 'log', level, message, ...(meta && { meta }), instanceId, rune: key })
    } else if (parsedLine.section) {
      try {
        parsedLine.section = checkedSection(parsedLine.section)
      } catch (err) {
        wrongSection ??= err
        return
      }
      if (direct) {
        names.push(parsedLine.section.name)
        status = Math.max(status, statusOf(parsedLine.section))
        if (wanted(parsedLine.section)) {
          matched = true
          process.stdout.write(renderSection(parsedLine.section) + '\n\n')
        }
      } else {
        sections.push(parsedLine.section)
        opts.onEvent?.({ type: 'section', section: parsedLine.section, instanceId, rune: key })
      }
    } else if (direct) {
      process.stdout.write(parsedLine.text + '\n')
    } else {
      text.push(parsedLine.text)
    }
  }
  const result = await spawnNative({ ...spawnOpts, onLine })
  if (wrongSection) throw wrongSection
  if (direct) {
    if (result.exitCode === 0 && names.length > 0 && !matched) throw new NoSectionError(opts.sections, names)
    return { directExitCode: result.exitCode || status }
  }
  const plain = text.join('\n').replace(/\n+$/, '')
  return plain ? [...sections, plain] : sections
}
