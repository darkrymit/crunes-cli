import { loadConfig } from '../../core/config.js'
import { runRune, describeConfigLayers, grantTarget } from '../resolver.js'
import { permissionHint } from './denial-hint.js'
import { renderSection } from '../../shared/render.js'
import { output, isVerbose } from '../../shared/output.js'
import { checkBatchPermission, buildMatchString } from './batch-permission.js'

import { isGlobMatch } from '../../shared/match.js'

export function parseBracketKey(token) {
  if (!token) return { key: null, bracketArgs: [] }
  const bracketStart = token.indexOf('[')
  if (bracketStart === -1) return { key: token, bracketArgs: [] }
  const bracketEnd = token.lastIndexOf(']')
  const key = token.slice(0, bracketStart)
  const inner = bracketEnd > bracketStart ? token.slice(bracketStart + 1, bracketEnd) : token.slice(bracketStart + 1)
  const bracketArgs = inner.trim() ? inner.trim().split(/\s+/) : []
  return { key: key || null, bracketArgs }
}

// An unquoted `key[-s a b]` reaches us split on whitespace by the shell.
// Rejoin the tokens up to the one closing the bracket so quoted and unquoted
// forms parse identically.
export function joinBracketTokens(argv) {
  const first = argv[0]
  if (!first || !first.includes('[') || first.includes(']')) return argv
  const end = argv.findIndex((tok, i) => i > 0 && tok.includes(']'))
  if (end === -1) return argv
  return [argv.slice(0, end + 1).join(' '), ...argv.slice(end + 1)]
}

export function parseSegment(rawArgv) {
  if (!rawArgv.length) return { key: null, sections: null, runeArgs: [] }
  const argv = joinBracketTokens(rawArgv)

  const { key, bracketArgs } = parseBracketKey(argv[0])

  if (key && key.startsWith('-')) {
    output.error(`Unknown option or misplaced flag: "${key}"`)
    output.info(`
Arguments must follow this strict structure:
  1. Global Flags    (e.g., --cwd, --verbose)
  2. Command         (e.g., run, bench)
  3. Command Flags   (e.g., --format, -b)
  4. Rune Key        (e.g., myrune[-s section])
  5. Rune Arguments  (e.g., --strict, pos-arg)

Example: crunes --cwd ./dir run myrune[-s summary] --strict
`.trimEnd())
    process.exit(1)
  }

  let sections = null
  let i = 0
  while (i < bracketArgs.length) {
    const tok = bracketArgs[i]
    if ((tok === '--section' || tok === '-s') && i + 1 < bracketArgs.length) {
      sections = bracketArgs[i + 1].split(',').map(s => s.trim()).filter(Boolean)
      i += 2
    } else if (tok.startsWith('--section=')) {
      sections = tok.slice(10).split(',').map(s => s.trim()).filter(Boolean)
      i++
    } else if (tok.startsWith('-s=')) {
      sections = tok.slice(3).split(',').map(s => s.trim()).filter(Boolean)
      i++
    } else {
      i++
    }
  }

  return { key, sections, runeArgs: argv.slice(1) }
}

export function parseRunArgs(argv) {
  let format = 'text'
  let failFast = false
  let allowBatch = false
  let i = 0

  while (i < argv.length) {
    const tok = argv[i]
    if (tok === '--format' && i + 1 < argv.length) {
      format = argv[i + 1]
      i += 2
    } else if (tok.startsWith('--format=')) {
      format = tok.slice(9)
      i++
    } else if (tok === '--fail-fast') {
      failFast = true
      i++
    } else if (tok === '-b' || tok === '--batch') {
      allowBatch = true
      i++
    } else {
      break
    }
  }

  const rawSegments = []
  let current = []
  for (const tok of argv.slice(i)) {
    if (allowBatch && tok === '+') {
      rawSegments.push(current)
      current = []
    } else {
      current.push(tok)
    }
  }
  rawSegments.push(current)

  const segments = rawSegments.map(parseSegment)
  return { segments, format, failFast, isBatch: allowBatch }
}


// A framed section line: `[instance:key:section] name [attrs]`, then the content.
function framedSection(prefix, section) {
  const rendered = renderSection(section)
  if (!rendered) return null
  const lines = rendered.split('\n')
  let contentStartIndex = 1
  let attrs = ''
  if (lines[1] && lines[1].startsWith('[')) {
    attrs = ' ' + lines[1]
    contentStartIndex = 2
  }
  return `${prefix} ${section.name}${attrs}\n${lines.slice(contentStartIndex).join('\n')}\n\n`
}

// Direct output is the section as markdown, unlabelled; framed output labels it with the rune.
function writeSection(direct, prefix, section) {
  const text = direct ? (renderSection(section) ?? '') + '\n\n' : framedSection(prefix, section)
  if (text) process.stdout.write(text)
}

export async function handler({
  segments,
  format = 'text',
  failFast = false,
  isBatch = false,
  projectRoot = process.cwd(),
  configRoot = projectRoot,
}) {
  // Early gating for empty/missing keys
  for (const seg of segments) {
    if (!seg.key) {
      output.error('Missing required argument: <rune>')
      process.exit(1)
    }
  }

  let config
  try {
    config = loadConfig(configRoot)
  } catch (err) {
    output.error(`Config unreadable: ${err.message}`)
    output.info('Run `crunes init` to create a config file.')
    process.exit(1)
  }

  if (isBatch) {
    const { resolvePluginRune } = await import('../resolver.js')
    const { loadPluginJson } = await import('../../plugin/manifest.js')
    for (const seg of segments) {
      let entry = config.runes?.[seg.key] ?? {}
      if (!entry.batch && seg.key.includes(':')) {
        try {
          const match = await resolvePluginRune(config, seg.key)
          if (match) {
            const runeKey = seg.key.slice(seg.key.indexOf(':') + 1)
            const pluginJson = await loadPluginJson(match.pluginDir)
            const pluginRuneBatch = pluginJson.runes?.[runeKey]?.batch
            if (pluginRuneBatch) entry = { batch: pluginRuneBatch }
          }
        } catch { /* plugin not installed — let checkBatchPermission deny */ }
      }
      const matchString = buildMatchString(seg.key, seg.runeArgs)
      const result = checkBatchPermission(entry, matchString)
      if (!result.allowed) {
        const spaceIdx = matchString.indexOf(' ')
        const subject = spaceIdx === -1 ? matchString : matchString.slice(spaceIdx + 1)
        const lines = [`Batch not permitted for "${matchString}" — ${result.reason}.`, '']
        lines.push(`  "batch" is a field of the rune entry, beside "run" — not inside a block:`)
        lines.push('')
        lines.push(`    "runes": { "${seg.key}": { "batch": { "allow": ["${subject}"] } } }`)
        lines.push('')
        lines.push(`  Patterns match the rune's arguments — here "${subject}" — or its bare key when it is`)
        lines.push(`  invoked with none. Edit the config that declares this rune: ${describeConfigLayers(configRoot ?? projectRoot)}.`)
        lines.push(`  Or drop -b and run the segments separately.`)
        output.error(lines.join('\n'))
        process.exit(1)
      }
    }
  }

  let anyFailed = false
  // A single rune in text format reaches the caller directly; batches and JSONL are framed.
  const direct = !isBatch && format === 'text' && segments.length === 1

  for (let i = 0; i < segments.length; i++) {
    const printedSections = new Set()
    const { key, sections: sectionFilter, runeArgs } = segments[i]
    let sections
    try {
      if (isVerbose) console.error(`[crunes:debug] Loading rune "${key}"`)
      
      sections = await runRune(projectRoot, config, key, runeArgs, {
        sections: sectionFilter,
        configDir: configRoot,
        instanceId: String(i + 1),
        direct,
        stdin: isBatch ? 'ignore' : 'inherit',
        onEvent(event) {
          const { type, level, message, meta, section, instanceId, rune } = event
          const prefix = level ? `[${instanceId}:${rune}:${type}:${level}]` : `[${instanceId}:${rune}:${type}]`
          if (format === 'jsonl') {
            if (type === 'section') {
              if (sectionFilter && !isGlobMatch(section.name, sectionFilter)) {
                return
              }
              printedSections.add(section)
            }
            process.stdout.write(JSON.stringify({
              type,
              rune,
              instance: instanceId,
              ...(level   != null ? { level }   : {}),
              ...(message != null ? { message } : {}),
              ...(meta    != null ? { meta }    : {}),
              ...(section != null ? { section } : {}),
            }) + '\n')
          } else {
            if (type === 'section') {
              if (!sectionFilter || isGlobMatch(section.name, sectionFilter)) {
                writeSection(direct, prefix, section)
                printedSections.add(section)
              }
            } else {
              // Diagnostics go to standard error, so standard output carries only results.
              // Run alone, a rune's log lines read as a program's own; framed, they are labelled.
              const attrsStr = meta && Object.keys(meta).length > 0
                ? ' ' + Object.entries(meta).map(([k, v]) => `[${k}: ${v}]`).join(' ')
                : ''
              if (direct) {
                process.stderr.write(`${message ?? ''}${attrsStr}\n`)
              } else if (message && message.includes('\n')) {
                process.stderr.write(`${prefix}${attrsStr}\n${message}\n\n`)
              } else {
                process.stderr.write(`${prefix} ${message ?? ''}${attrsStr}\n`)
              }
            }
          }
        }
      })
      
      if (isVerbose) console.error(`[crunes:debug] Rune "${key}" completed with ${sections?.length ?? 0} sections`)
    } catch (err) {
      const msg = isVerbose ? (err.stack || err.message) : err.message
      const hint = permissionHint(err.message, {
        ...(await grantTarget(config, key)),
        lifecycle: 'run',
        configLayers: describeConfigLayers(configRoot ?? projectRoot),
      })
      output.error(`Rune "${key}" failed: \n${msg}${hint ?? ''}`)
      anyFailed = true
      if (failFast) process.exit(1)
      continue
    }

    if (sections?.directExitCode !== undefined) return process.exit(sections.directExitCode)

    if (!sections) {
      const available = Object.keys(config.runes ?? {}).join(', ') || '(none)'
      output.error(`Unknown key: "${key}". Available: ${available}. Looked in: ${describeConfigLayers(configRoot ?? projectRoot)}.`)
      anyFailed = true
      if (failFast) process.exit(1)
      continue
    }

    const filtered = sectionFilter
      ? sections.filter(s => isGlobMatch(s.name, sectionFilter))
      : sections

    // Print any sections returned by the rune that were not progressively emitted
    const instanceId = String(i + 1)
    for (const sect of filtered) {
      const alreadyPrinted = Array.from(printedSections).some(p => p.name === sect.name)
      if (!alreadyPrinted) {
        if (format === 'jsonl') {
          process.stdout.write(JSON.stringify({
            type: 'section',
            rune: key,
            instance: instanceId,
            section: sect
          }) + '\n')
        } else {
          writeSection(direct, `[${instanceId}:${key}:section]`, sect)
        }
        printedSections.add(sect)
      }
    }
  }

  if (anyFailed) process.exit(1)
}
