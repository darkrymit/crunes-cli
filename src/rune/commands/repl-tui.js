import fs from 'node:fs'
import path from 'node:path'
import {
  CombinedAutocompleteProvider,
  Container,
  Editor,
  Loader,
  Markdown,
  ProcessTerminal,
  Text,
  TuiMainScreen,
  matchesKey,
} from '@earendil-works/pi-tui'
import { getStorePath } from '../../store/index.js'
import { renderSection } from '../../shared/render.js'
import { parseArgs } from '../api/args-parser.js'
import { permissionHint } from './denial-hint.js'
import { errorText } from './error-text.js'
import { describeConfigLayers } from '../resolver.js'
import { BUILTIN_SLASH_COMMANDS, limitInput, parseReplReturn, parseSlashCommand, buildCommandHelp } from './repl.js'

const c = (code) => (s) => `\x1b[${code}m${s}\x1b[0m`
const dim = c('2'), cyan = c('36'), bold = c('1'), red = c('31'), yellow = c('33'), italic = c('3'), under = c('4'), strike = c('9')
const perLine = (style) => (s) => s.split('\n').map(style).join('\n')

const markdownTheme = {
  heading: (s) => bold(cyan(s)),
  link: under,
  linkUrl: dim,
  code: yellow,
  codeBlock: (s) => s,
  codeBlockBorder: dim,
  quote: italic,
  quoteBorder: dim,
  hr: dim,
  listBullet: cyan,
  bold,
  italic,
  strikethrough: strike,
  underline: under,
}

const HINT = dim('Enter send · Shift+Enter / Ctrl+J newline · Tab complete · ↑ history · Ctrl+R search · Ctrl+C cancel · /exit')

export function getHistoryFilePath(runeKey) {
  const safe = String(runeKey ?? 'rune').replace(/[^a-zA-Z0-9._-]/g, '_')
  return path.join(getStorePath(), 'repl-history', `${safe}.txt`)
}

export function normalizeCompletionItems(candidates = []) {
  return candidates.map(item => {
    if (typeof item === 'string') return { name: item, description: '' }
    return {
      name: item.value ?? item.label ?? '',
      description: item.description ?? '',
    }
  }).filter(item => item.name)
}

export async function runTuiRepl({
  key,
  allowKey = key,
  session,
  closeSession = () => session.dispose().catch(() => {}),
  inputTimeoutMs = 0,
  sectionFilter,
  configRoot,
  projectRoot,
  buildHelpText,
  setScreen,
}) {
  const historyFile = getHistoryFilePath(key)
  let history = []
  try {
    if (fs.existsSync(historyFile)) {
      history = fs.readFileSync(historyFile, 'utf8').split('\n\u0000\n').filter(Boolean)
    }
  } catch { /* ignore unreadable history */ }

  const tui = new TuiMainScreen(new ProcessTerminal())
  const log = new Container()
  // The input box has no room for a prompt of the rune's own, so it stands in the line above it.
  let prompt = session.initialPrompt?.trimEnd()
  const statusLine = () => prompt ? `${bold(cyan(prompt))}  ${HINT}` : HINT
  const status = new Text(statusLine())
  const editor = new Editor(tui, {
    borderColor: cyan,
    selectList: { selectedPrefix: cyan, selectedText: bold, description: dim, scrollInfo: dim, noMatch: dim },
  })

  const slashCommands = [
    ...BUILTIN_SLASH_COMMANDS.map(cmd => ({ name: cmd.name, description: cmd.description })),
    ...(session.commandsSchema?.commands ?? []).map(cmd => ({ name: cmd.name, description: cmd.description ?? '' })),
  ]

  const baseAutocomplete = new CombinedAutocompleteProvider(slashCommands, process.cwd())
  if (session.complete) {
    editor.setAutocompleteProvider({
      async getSuggestions(lines, cursorLine, cursorCol, options) {
        const line = lines[cursorLine] ?? ''
        const before = line.slice(0, cursorCol)
        if (before.startsWith('/')) {
          return baseAutocomplete.getSuggestions(lines, cursorLine, cursorCol, options)
        }
        const tokens = before.length === 0 ? [''] : before.trimStart().split(/\s+/)
        if (before.length > 0 && before.endsWith(' ')) tokens.push('')
        const partial = tokens[tokens.length - 1] ?? ''
        try {
          const raw = await session.complete(tokens)
          const items = normalizeCompletionItems(raw)
            .filter(item => item.name.toLowerCase().startsWith(partial.toLowerCase()))
            .map(item => ({ value: item.name, label: item.name, description: item.description }))
          return items.length ? { items, prefix: partial } : null
        } catch {
          return null
        }
      },
      applyCompletion(lines, cursorLine, cursorCol, item, prefix) {
        return baseAutocomplete.applyCompletion(lines, cursorLine, cursorCol, item, prefix)
      },
    })
  } else {
    editor.setAutocompleteProvider(baseAutocomplete)
  }

  for (const h of history) editor.addToHistory(h)

  if (session.banner) {
    log.addChild(new Markdown(session.banner, 1, 0, markdownTheme))
  }

  tui.addChild(log)
  tui.addChild(status)
  tui.addChild(editor)
  tui.setFocus(editor)

  function appendSection(section) {
    if (section?.data?.type === 'markdown') {
      const heading = section.title ? `## ${section.title}\n\n` : ''
      log.addChild(new Markdown(`${heading}${section.data.content ?? ''}`, 1, 0, markdownTheme))
    } else {
      const rendered = renderSection(section, { plain: false, piped: false })
      if (rendered) log.addChild(new Text(rendered, 1, 0))
    }
    tui.requestRender()
  }

  function appendNotice(text, style = dim) {
    log.addChild(new Text(perLine(style)(text), 1, 0))
    tui.requestRender()
  }

  setScreen({ section: appendSection, log: message => appendNotice(message, s => s) })

  let busy = null
  let search = null
  let doneResolve = null
  const donePromise = new Promise(resolve => { doneResolve = resolve })
  let closed = false

  function findMatch(query) {
    for (let i = history.length - 1; i >= 0; i--) {
      if (history[i].includes(query)) return history[i]
    }
    return ''
  }

  function showSearch() {
    const match = search.match ? search.match.split('\n')[0] : dim('no match')
    status.setText(yellow(`(reverse-i-search)\`${search.query}': `) + match)
    tui.requestRender()
  }

  function endSearch(accept) {
    if (accept && search.match) editor.setText(search.match)
    search = null
    status.setText(statusLine())
    tui.requestRender()
  }

  async function finish(message) {
    if (closed) return
    closed = true
    if (message) appendNotice(message, dim)
    tui.stop()
    await closeSession()
    doneResolve()
  }

  /** End the session the way /exit does: the rune is told the input has ended, then cleaned up. */
  let ending = null
  async function leave() {
    // Asked again: the rune is taking too long to finish.
    if (ending) { ending.abort(); return }
    ending = new AbortController()
    busy?.abort()
    const clearLimit = limitInput(ending, inputTimeoutMs)
    await session.step({ type: 'eof', text: '' }, { signal: ending.signal }).catch(() => {})
    clearLimit()
    await finish()
  }

  tui.addInputListener((data) => {
    if (search) {
      if (matchesKey(data, 'enter')) { endSearch(true); return { consume: true } }
      if (matchesKey(data, 'escape') || matchesKey(data, 'ctrl+c')) { endSearch(false); return { consume: true } }
      if (matchesKey(data, 'backspace')) search.query = search.query.slice(0, -1)
      else if (data.length === 1 && data >= ' ') search.query += data
      else return { consume: true }
      search.match = findMatch(search.query)
      showSearch()
      return { consume: true }
    }
    if (matchesKey(data, 'ctrl+r')) {
      search = { query: '', match: '' }
      showSearch()
      return { consume: true }
    }
    if (matchesKey(data, 'ctrl+d') && !editor.getText()) {
      leave()
      return { consume: true }
    }
    if (matchesKey(data, 'ctrl+c')) {
      if (busy) { busy.abort(); return { consume: true } }
      if (editor.getText()) { editor.setText(''); return { consume: true } }
      leave()
      return { consume: true }
    }
    return undefined
  })

  editor.onSubmit = async (text) => {
    if (busy || !text || closed) return
    history.push(text)
    editor.addToHistory(text)
    try {
      fs.mkdirSync(path.dirname(historyFile), { recursive: true })
      fs.writeFileSync(historyFile, history.slice(-1000).join('\n\u0000\n'), 'utf8')
    } catch { /* ignore history write errors */ }

    const lead = `${prompt || '›'} `
    log.addChild(new Text(perLine(dim)(lead + text.replace(/\n/g, '\n' + ' '.repeat(lead.length))), 1, 0))

    const slash = parseSlashCommand(text)
    if (slash) {
      if (slash.name === 'exit') {
        await leave()
        return
      }
      if (slash.name === 'clear') {
        log.clear?.()
        tui.requestRender()
        return
      }
      if (slash.name === 'help') {
        const help = slash.rest
          ? buildCommandHelp(slash.rest, session.commandsSchema)
          : buildHelpText()
        appendNotice(help, dim)
        return
      }
      if (!session.commandsSchema?.commands?.some(cmd => cmd.name === slash.name)) {
        appendNotice(`Unknown command: /${slash.name}. Run /help to see available commands.`, red)
        return
      }
    }

    busy = new AbortController()
    const clearLimit = limitInput(busy, inputTimeoutMs)
    editor.disableSubmit = true
    const spinner = new Loader(tui, cyan, dim, 'running… (Ctrl+C to cancel)')
    log.addChild(spinner)
    tui.requestRender()

    try {
      let event
      if (slash) {
        const cmdSchema = {
          commands: session.commandsSchema.commands,
          options: [], positionals: [], examples: [],
        }
        const cmdTokens = slash.rest ? [slash.name, ...slash.rest.split(/\s+/)] : [slash.name]
        event = { type: 'command', args: parseArgs(cmdTokens, cmdSchema) }
      } else {
        event = { type: 'line', text }
      }
      const result = await session.step(event, { signal: busy.signal })
      const sig = parseReplReturn(result)
      if (sig.type === 'done') {
        await finish(sig.message)
      } else if (sig.prompt !== null) {
        prompt = sig.prompt.trimEnd()
        if (!search) status.setText(statusLine())
      }
    } catch (err) {
      if (err?.name === 'AbortError') {
        appendNotice('Cancelled.', yellow)
      } else {
        const msg = errorText(err, projectRoot)
        const hint = permissionHint(err.message, {
          key: allowKey, lifecycle: 'repl', configLayers: describeConfigLayers(configRoot),
        })
        appendNotice(`Error: ${msg}${hint ?? ''}`, red)
      }
    } finally {
      clearLimit()
      spinner.stop()
      log.removeChild(spinner)
      busy = null
      editor.disableSubmit = false
      tui.requestRender()
    }
  }

  tui.start()
  await donePromise
}
