import fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { getPackagesJsonPath } from '../../store/index.js'
import { loadConfig } from '../../core/config.js'
import { enumerateRunes } from '../../rune/enumerate.js'
import { parseArgs } from '../../rune/api/args-parser.js'
import { parseFlags } from '../../rune/api/option-flags.js'
import { nodeFor } from '../../rune/native/schema.js'
import { exitAfterRune, noteIsolateStillEnding } from '../../shared/exit.js'

/** How long the args() of a rune may take before Tab offers nothing. */
const TAB_LIMIT_MS = 2_000

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** The folder a global option such as --cwd names before the rune's own words, or null. */
function folderOption(tokens, name) {
  const idx = tokens.findIndex(t => t === name || t.startsWith(`${name}=`))
  const value = tokens[idx]?.includes('=') ? tokens[idx].slice(name.length + 1) : tokens[idx + 1]
  return idx !== -1 && value ? path.resolve(value) : null
}

function loadRuneKeys(dir) {
  try {
    const configPath = path.join(dir, '.crunes', 'config.json')
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'))
    return Object.keys(config.runes ?? {})
  } catch { return [] }
}

function loadPackageNames(list) {
  try {
    const registry = JSON.parse(fs.readFileSync(getPackagesJsonPath(), 'utf8'))
    return Object.keys(registry[list] ?? {})
  } catch { return [] }
}

/** Every rune `run`, `repl` and `docs rune` know: of the project, of plugins and of the global config. */
async function allRuneKeys(configRoot) {
  try {
    return (await enumerateRunes(loadConfig(configRoot))).map(e => e.key)
  } catch { return [] }
}

const VALUED_FLAGS = ['--format', '-s', '--section', '--cwd', '--ccd']

/** Where the rune key stands among the words after `run` or `repl`, or -1 while it is being typed. */
function keyPosition(words) {
  let i = 0
  while (i < words.length - 1 && words[i].startsWith('-')) i += VALUED_FLAGS.includes(words[i]) ? 2 : 1
  return i < words.length - 1 ? i : -1
}

/** The values a schema allows for the word at the end of `words`, its commands and its options. */
export function schemaCandidates(schema, words) {
  if (!schema) return []
  const partial = words.at(-1)
  const before = words.slice(0, -1)
  const parsed = parseArgs(before, schema)
  const { node, options } = nodeFor(schema, parsed.$commands)
  const choicesOf = declared => (declared?.choices ?? []).map(String)
  const onlyArguments = before.includes('--')
  const matching = (candidates, start = partial) => candidates.filter(c => c.startsWith(start))

  if (!onlyArguments) {
    const flags = options.map(o => ({ ...parseFlags(o.flags), choices: choicesOf(o), long: o.flags.includes('--') }))
    const find = word => flags.find(f => (f.long && word === `--${f.flag}`) || word === `-${f.alias}`)
    const [name, value] = partial.startsWith('--') && partial.includes('=') ? partial.split(/=(.*)/s) : []
    if (name) return matching(find(name)?.choices ?? [], value).map(c => `${name}=${c}`)
    const waiting = find(before.at(-1) ?? '')
    if (waiting && waiting.type !== 'boolean') return matching(waiting.choices)
    if (partial.startsWith('-')) {
      const long = flags.map(f => (f.long ? `--${f.flag}` : `-${f.flag}`))
      return matching([...new Set([...long, '--help', ...(partial === '-' ? flags.filter(f => f.long && f.alias).map(f => `-${f.alias}`) : [])])])
    }
  }

  const given = parsed._.length
  const positionals = node.positionals ?? []
  const next = positionals[given] ?? (positionals.at(-1)?.spec.includes('...') ? positionals.at(-1) : null)
  const commands = given === 0 && !onlyArguments ? (node.commands ?? []).map(c => c.name) : []
  return matching([...commands, ...choicesOf(next)])
}

/** What to offer after a rune's key: its args() says so, with the rune's own permissions and vars. */
async function runeCandidates(command, key, words, roots) {
  const lifecycle = command === 'repl' ? 'repl' : 'run'
  const docs = await runeDocs(key, roots, lifecycle)
  return schemaCandidates(lifecycle === 'repl' ? docs?.repl?.argsSchema : docs?.schema, words)
}

async function runeDocs(key, { projectRoot, configRoot, signal }, lifecycle = 'run') {
  const { resolveRuneDocs } = await import('../../docs/commands/rune.js')
  return resolveRuneDocs(loadConfig(configRoot), key.replace(/^project:/, ''), projectRoot, configRoot, { only: lifecycle, signal })
}

/** References for `docs`: folders first, then what is in the one being typed, sections after `#` or a dot. */
async function docsCandidates(command, partial, { projectRoot, configRoot, signal }) {
  if (command === 'rune') {
    const keys = await allRuneKeys(configRoot)
    const key = keys.filter(k => partial.startsWith(`${k}.`)).sort((a, b) => b.length - a.length)[0]
    if (!key) return keys
    const { flattenCommands } = await import('../../docs/help-render.js')
    const docs = await runeDocs(key, { projectRoot, configRoot, signal })
    return flattenCommands(docs?.schema?.commands).map(c => `${key}.${c.path.replaceAll(' ', '.')}`)
  }
  const { openCatalog, readSections } = await import('../../docs/catalog.js')
  const { contentsOf } = await import('../../docs/references.js')
  const catalog = await openCatalog({ projectRoot, configRoot })
  const home = { utils: 'utils/', library: '@lib/', lib: '@lib/', globals: 'globals/' }[command] ?? ''
  const typed = partial.startsWith(home) ? partial : home + partial
  const back = reference => partial.startsWith(home) ? reference : reference.slice(home.length)
  const [, short, mark] = /^(.*?)([.#])/.exec(typed.slice(home.length || typed.lastIndexOf('/') + 1)) ?? []
  if (mark) {
    const start = typed.slice(0, home.length || typed.lastIndexOf('/') + 1)
    const page = catalog.pages.find(p => p.reference === start + short) ?? (mark === '.' && catalog.pages.find(p => p.reference === `utils/${short}`))
    return page ? (await readSections(page)).map(s => back(start + short + mark + s.name)) : []
  }
  return contentsOf(typed.slice(0, Math.max(0, typed.lastIndexOf('/'))), catalog).map(item => back(item.reference))
}

function logDebug(err) {
  if (process.env.CRUNES_COMPLETION_DEBUG !== '1') return
  try {
    const line = `[${new Date().toISOString()}] ${err?.stack ?? err}\n`
    fs.appendFileSync(path.join(os.tmpdir(), 'crunes-completion.log'), line)
  } catch { /* ignore */ }
}

// ─── Core Dynamic Resolver ────────────────────────────────────────────────────

/** For `run` and `repl` with a key: that command, the key and the words after it. */
function findRuneWords(args) {
  let at = 0
  while (at < args.length && args[at].startsWith('-')) at += ['--cwd', '--ccd'].includes(args[at]) ? 2 : 1
  const command = args[at]
  if (!['run', 'repl'].includes(command)) return null
  const rest = args.slice(at + 1)
  const position = keyPosition(rest)
  return position === -1 ? null : { command, key: rest[position], words: rest.slice(position + 1) }
}

export async function resolveCompletions(tokens, program, { cwd, signal } = {}) {
  const args = tokens.slice(1) // Remove 'crunes'
  const partialWord = args.length > 0 ? args[args.length - 1] : ''
  const prevWord = args.length > 1 ? args[args.length - 2] : ''

  const runes = findRuneWords(args)
  const ownWords = runes ? args.slice(0, args.length - runes.words.length) : args
  const projectRoot = cwd ?? folderOption(ownWords, '--cwd') ?? process.cwd()
  const configRoot = folderOption(ownWords, '--ccd') ?? projectRoot
  if (runes) return runeCandidates(runes.command, runes.key, runes.words, { projectRoot, configRoot, signal })

  let currentCmd = program
  const positionalArgs = []
  let skipNext = false

  const getOpt = (cmd, word) => cmd.options.find(o => o.short === word || o.long === word)
      ?? program.options.find(o => o.short === word || o.long === word)

  // 1. Walk the AST (Now strictly aware of `=` attached values)
  for (let i = 0; i < args.length - 1; i++) {
    if (skipNext) { skipNext = false; continue }

    const arg = args[i]

    if (arg.startsWith('-')) {
      const hasEquals = arg.includes('=')
      const flagName = hasEquals ? arg.split('=')[0] : arg
      const opt = getOpt(currentCmd, flagName)

      // If it takes a value and didn't use `=`, skip the next word
      if (opt && (opt.required || opt.optional) && !hasEquals) skipNext = true
      continue
    }

    const nextCmd = currentCmd.commands.find(c => c.name() === arg || c.aliases().includes(arg))
    if (nextCmd) {
      currentCmd = nextCmd
      positionalArgs.length = 0 // Reset args because we entered a subcommand
    } else {
      positionalArgs.push(arg)
    }
  }

  const candidates = new Set()

  // 2. Identify if we are completing a flag value (Handles both space and `=` syntax)
  let activeOpt = null
  let matchTarget = partialWord
  let prefix = '' // To prepend `--flag=` back onto the result

  if (partialWord.startsWith('-') && partialWord.includes('=')) {
    // User is typing `--format=m...`
    const idx = partialWord.indexOf('=')
    const flagName = partialWord.slice(0, idx)
    activeOpt = getOpt(currentCmd, flagName)
    matchTarget = partialWord.slice(idx + 1)
    prefix = flagName + '='
  } else if (!prevWord.includes('=')) {
    // User typed `--format m...` (If prevWord had '=', the value is already complete)
    activeOpt = getOpt(currentCmd, prevWord)
  }

  // 3a. Special-case: --format on rune passthrough commands (no longer registered as Commander option)
  if (!activeOpt && prevWord === '--format' && ['run', 'repl'].includes(currentCmd.name())) {
    return (currentCmd.name() === 'run' ? ['text', 'json', 'jsonl'] : ['text', 'jsonl']).filter(c => c.startsWith(matchTarget))
  }

  // 3. Explicit Flag Value Mapping
  if (activeOpt) {
    let optCandidates = []

    if (activeOpt.argChoices?.length) optCandidates = [...activeOpt.argChoices]
    else if (activeOpt.flags.includes('<rune>')) optCandidates = loadRuneKeys(configRoot)

    if (optCandidates.length > 0) {
      // Stitch the prefix back on so the terminal correctly replaces the whole word!
      return optCandidates
          .filter(c => c.startsWith(matchTarget))
          .map(c => prefix + c)
    }

    // Native File Fallback for all other flags
    if (activeOpt.required || activeOpt.optional) return []
  }

  // 4. Suggest Flags (Only if they aren't currently typing after an `=`)
  if (partialWord.startsWith('-') && !partialWord.includes('=')) {
    const addOpts = (cmd) => cmd.options.forEach(opt => {
      if (opt.long) candidates.add(opt.long)
      if (opt.short) candidates.add(opt.short)
    })
    addOpts(currentCmd)
    if (currentCmd !== program) addOpts(program) // Inject global flags
    return Array.from(candidates).filter(c => c.startsWith(partialWord))
  }

  // 5. Match cursor position to Commander's registered arguments
  const argDefs = currentCmd.registeredArguments
  let targetArgIndex = positionalArgs.length

  if (argDefs.length > 0 && targetArgIndex >= argDefs.length && argDefs[argDefs.length - 1].variadic) {
    targetArgIndex = argDefs.length - 1
  }

  const argDef = argDefs[targetArgIndex]

  // 6. Global Keys Mapping!
  if (argDef) {
    const argName = argDef.name()

    if (argName === 'references') (await docsCandidates(currentCmd.name(), partialWord, { projectRoot, configRoot, signal })).forEach(c => candidates.add(c))
    else if (argName === 'rune') (await allRuneKeys(configRoot)).forEach(k => candidates.add(k))
    else if (positionalArgs.length === 0 && argName === 'args' && ['run', 'repl'].includes(currentCmd.name())) {
      (await allRuneKeys(configRoot)).forEach(k => candidates.add(k))
    } else if (argName === 'plugin' || argName === 'plugins') loadPackageNames('plugins').forEach(p => candidates.add(p))
    else if (argName === 'library' || argName === 'libraries') loadPackageNames('libraries').forEach(p => candidates.add(p))
    else if (argName === 'template-source') {
      candidates.add('local')
      loadPackageNames('plugins').forEach(p => candidates.add(p))
    }
    else if (argName === 'shell') {
      ['bash', 'zsh', 'fish', 'powershell'].forEach(s => candidates.add(s))
    }
  }

  // 7. Suggest Subcommands
  if (!argDef || currentCmd.commands.length > 0) {
    currentCmd.commands.forEach(cmd => candidates.add(cmd.name()))
  }

  return Array.from(candidates).filter(c => c.startsWith(partialWord))
}

// ─── Shell handlers ───────────────────────────────────────────────────────────

/**
 * Print what `resolve()` finds, and end. A terminal waits for this at every Tab, so nothing else may
 * appear, such as what args() logs, and it ends after the limit however long args() still takes.
 * The signal given to `resolve` stops such an args(): Node crashes when it is ended while one computes.
 */
async function answer(resolve) {
  const write = process.stdout.write.bind(process.stdout)
  process.stdout.write = process.stderr.write = () => true
  const stop = new AbortController()
  let timer
  const limit = new Promise(done => { timer = setTimeout(done, TAB_LIMIT_MS, null) })
  const found = await Promise.race([Promise.resolve(stop.signal).then(resolve).catch(err => { logDebug(err); return [] }), limit])
  clearTimeout(timer)
  process.stdout.write = write
  if (found?.length) write(found.join('\n') + '\n')
  if (found === null) {
    noteIsolateStillEnding()
    stop.abort()
  }
  exitAfterRune(0)
}

/** The words of a command line up to the cursor, the one being typed last. */
function wordsUntil(line, point) {
  const partial = line.slice(0, point)
  const tokens = partial.split(/\s+/).filter((t, i, arr) => i < arr.length - 1 || t !== '')
  if (partial.endsWith(' ')) tokens.push('')
  return tokens
}

export function wordsHandler(words, program) {
  return answer(signal => resolveCompletions(words, program, { signal }))
}

export function powershellHandler(elements, program) {
  const line = process.env.CRUNES_COMP_LINE ?? elements[0] ?? ''
  const point = parseInt(process.env.CRUNES_COMP_POINT ?? elements[1] ?? String(line.length), 10)
  const words = wordsUntil(line, point)
  if (words[0] === '&') words.shift() // & crunes run …
  return answer(signal => resolveCompletions(words, program, { signal }))
}

export function bashHandler(program) {
  const line = process.env.COMP_LINE ?? ''
  const tokens = wordsUntil(line, parseInt(process.env.COMP_POINT ?? String(line.length), 10))
  return answer(async signal => {
    const candidates = await resolveCompletions(tokens, program, { signal })
    // bash also splits words at '=' and ':' (COMP_WORDBREAKS), so it replaces only what follows the
    // last one, and what stands before it must not be printed again.
    const kept = /^.*[=:]/.exec(tokens.at(-1) ?? '')?.[0].length ?? 0
    return candidates.map(c => c.slice(kept))
  })
}

// ─── Installation hooks ───────────────────────────────────────────────────────

const HOOKS = {
  bash:       "complete -C 'crunes completions bash' crunes\n",
  zsh:        `_crunes() { local -a found; found=(\${(f)"$(crunes completions zsh "\${(@)words[1,CURRENT]}")"}); compadd -a found }; compdef _crunes crunes\n`,
  fish:       "complete -c crunes -f -a \"(crunes completions fish (commandline -opc) (commandline -ct))\"\n",
  powershell: "Register-ArgumentCompleter -Native -CommandName crunes -ScriptBlock { param($w,$ast,$pos); $line = $ast.Extent.Text; if ([string]::IsNullOrEmpty($w)) { $line += ' ' }; $env:CRUNES_COMP_LINE = $line; $env:CRUNES_COMP_POINT = $pos; $res = & crunes completions powershell; if ($res) { $res | Where-Object { $_ -like \"$w*\" } | ForEach-Object { [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_) } } }\n",
}

function defaultProfilePath(shell) {
  const home = os.homedir()
  if (shell === 'bash') return path.join(home, '.bashrc')
  if (shell === 'zsh') return path.join(home, '.zshrc')
  if (shell === 'fish') return path.join(home, '.config', 'fish', 'config.fish')

  if (shell === 'powershell') {
    if (process.platform === 'win32') {
      const pwshCorePath = path.join(home, 'Documents', 'PowerShell', 'Microsoft.PowerShell_profile.ps1')
      const winPwshPath = path.join(home, 'Documents', 'WindowsPowerShell', 'Microsoft.PowerShell_profile.ps1')
      if (fs.existsSync(path.dirname(pwshCorePath))) return pwshCorePath
      return winPwshPath
    } else {
      return path.join(home, '.config', 'powershell', 'Microsoft.PowerShell_profile.ps1')
    }
  }
}

export async function installHandler(shell, { profilePath } = {}) {
  const hook = HOOKS[shell]
  if (!hook) throw new Error(`Unknown shell: ${shell}. Supported: bash, zsh, fish, powershell`)

  const target = profilePath ?? defaultProfilePath(shell)
  await fsPromises.mkdir(path.dirname(target), { recursive: true })

  let existing = ''
  try {
    existing = await fsPromises.readFile(target, 'utf8')
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
  }

  const hookLine = hook.trim()
  if (existing.includes(hookLine)) {
    console.log(`crunes completions already present in ${target}`)
    return
  }

  await fsPromises.appendFile(target, (existing.length ? '\n' : '') + hook)
  console.log(`crunes completions installed in ${target}`)
  console.log(`Restart your shell or run: source ${target}`)
}