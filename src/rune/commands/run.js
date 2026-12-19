import { loadConfig, CONFIG_HINT } from '../../core/config.js'
import { RuneTimeoutError, TIMEOUT_STATUS } from '../../core/errors.js'
import { runRune, describeConfigLayers } from '../resolver.js'
import { permissionHint } from './denial-hint.js'
import { renderSection } from '../../shared/render.js'
import { output, isVerbose, isPlain } from '../../shared/output.js'
import { isGlobMatch } from '../../shared/match.js'
import { closestMatch } from '../../cli/argv.js'

const VALID_FORMATS = new Set(['text', 'json', 'jsonl'])
const RUN_FLAGS = ['--format', '-s', '--section', '--cwd', '--ccd', '-p', '--plain', '-y', '--yes', '--verbose']

function emitError(format, { code, message, hint }) {
  output.error(message)
  if (hint) console.error(`hint: ${hint}`)
  if (format === 'json' || format === 'jsonl') {
    process.stdout.write(JSON.stringify({
      type: 'error',
      code,
      message,
      ...(hint ? { hint } : {}),
    }) + '\n')
  }
}

function usageExit(message) {
  output.error(message)
  output.info('Usage: crunes run [--format text|json|jsonl] [-s s1,s2] <rune> [rune-args...]')
  process.exit(2)
}

export function parseRunArgs(argv) {
  let format = process.env.CRUNES_FORMAT || 'text'
  let sections = null
  let i = 0

  while (i < argv.length) {
    const tok = argv[i]
    if (tok === '--format') {
      if (i + 1 >= argv.length) usageExit('Missing value for --format')
      format = argv[i + 1]
      i += 2
    } else if (tok.startsWith('--format=')) {
      format = tok.slice(9)
      i++
    } else if (tok === '-s' || tok === '--section') {
      if (i + 1 >= argv.length) usageExit(`Missing value for ${tok}`)
      sections = argv[i + 1].split(',').map(s => s.trim()).filter(Boolean)
      i += 2
    } else if (tok.startsWith('--section=')) {
      sections = tok.slice(10).split(',').map(s => s.trim()).filter(Boolean)
      i++
    } else if (tok.startsWith('-s=')) {
      sections = tok.slice(3).split(',').map(s => s.trim()).filter(Boolean)
      i++
    } else if (tok.startsWith('-')) {
      const suggestion = closestMatch(tok.split('=')[0], RUN_FLAGS)
      const hint = suggestion ? ` Did you mean "${suggestion}"?` : ''
      usageExit(`Unknown option or misplaced flag: "${tok}".${hint}`)
    } else {
      break
    }
  }

  if (!VALID_FORMATS.has(format)) {
    usageExit(`Invalid format "${format}". Expected: text, json, jsonl.`)
  }

  const key = argv[i] ?? null
  const runeArgs = argv.slice(i + 1)
  return { key, sections, runeArgs, format }
}

function writeSection(section) {
  const rendered = renderSection(section)
  if (rendered) process.stdout.write(`${rendered}\n\n`)
}

export async function handler({
  key,
  sections: sectionFilter = null,
  runeArgs = [],
  format = process.env.CRUNES_FORMAT || 'text',
  projectRoot = process.cwd(),
  configRoot = projectRoot,
} = {}) {
  if (!VALID_FORMATS.has(format)) {
    emitError(format, {
      code: 'USAGE_ERROR',
      message: `Invalid format "${format}". Expected: text, json, jsonl.`,
    })
    process.exit(2)
  }

  if (!key) {
    emitError(format, {
      code: 'USAGE_ERROR',
      message: 'Missing required argument: <rune>',
      hint: 'crunes list',
    })
    process.exit(2)
  }

  let config
  try {
    config = loadConfig(configRoot)
  } catch (err) {
    emitError(format, {
      code: 'CONFIG_ERROR',
      message: `Config unreadable: ${err.message}`,
      hint: CONFIG_HINT,
    })
    process.exit(1)
  }

  const direct = format === 'text'
  const printedSections = new Set()
  const collectedSections = []
  let sections

  try {
    if (isVerbose) console.error(`[crunes:debug] Loading rune "${key}"`)

    sections = await runRune(projectRoot, config, key, runeArgs, {
      sections: sectionFilter,
      configDir: configRoot,
      instanceId: '1',
      direct,
      stdin: 'inherit',
      runtime: { lifecycle: 'run', format, plain: isPlain(), isTTY: !!process.stdout.isTTY },
      onEvent(event) {
        const { type, level, message, meta, section, rune } = event
        if (format === 'jsonl') {
          if (type === 'section') {
            if (sectionFilter && !isGlobMatch(section.name, sectionFilter)) return
            printedSections.add(section)
          }
          process.stdout.write(JSON.stringify({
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
            writeSection(section)
          }
        } else {
          const attrsStr = meta && Object.keys(meta).length > 0
            ? ' ' + Object.entries(meta).map(([k, v]) => `[${k}: ${v}]`).join(' ')
            : ''
          process.stderr.write(`${message ?? ''}${attrsStr}\n`)
        }
      },
    })

    if (isVerbose) console.error(`[crunes:debug] Rune "${key}" completed with ${sections?.length ?? 0} sections`)
  } catch (err) {
    if (err instanceof RuneTimeoutError) {
      emitError(format, { code: 'TIMEOUT', message: err.message })
      process.exit(TIMEOUT_STATUS)
    }
    const msg = isVerbose ? (err.stack || err.message) : err.message
    const hint = permissionHint(err.message, {
      key,
      lifecycle: 'run',
      configLayers: describeConfigLayers(configRoot ?? projectRoot),
    })
    emitError(format, {
      code: 'RUN_FAILED',
      message: `Rune "${key}" failed: \n${msg}${hint ?? ''}`,
    })
    process.exit(1)
  }

  if (sections?.directExitCode !== undefined) return process.exit(sections.directExitCode)

  if (!sections) {
    const available = Object.keys(config.runes ?? {}).join(', ') || '(none)'
    emitError(format, {
      code: 'UNKNOWN_RUNE',
      message: `Unknown key: "${key}". Available: ${available}. Looked in: ${describeConfigLayers(configRoot ?? projectRoot)}.`,
      hint: 'crunes list',
    })
    process.exit(1)
  }

  const filtered = sectionFilter
    ? sections.filter(s => isGlobMatch(s.name, sectionFilter))
    : sections

  for (const sect of filtered) {
    const alreadyPrinted = Array.from(printedSections).some(p => p.name === sect.name)
    if (!alreadyPrinted) {
      if (format === 'jsonl') {
        process.stdout.write(JSON.stringify({
          type: 'section',
          rune: key,
          instance: '1',
          section: sect,
        }) + '\n')
      } else if (format === 'json') {
        collectedSections.push(sect)
      } else {
        writeSection(sect)
      }
      printedSections.add(sect)
    }
  }

  if (sectionFilter && printedSections.size === 0 && sections.length > 0) {
    const available = sections.map(s => s.name).join(', ')
    output.warn(`No sections matched "${sectionFilter.join(', ')}". Available: ${available}`)
  }

  if (format === 'json') {
    process.stdout.write(JSON.stringify({ rune: key, sections: collectedSections }, null, 2) + '\n')
  }

  if ([...sections, ...printedSections].some(s => s?.attrs?.error === 'usage')) process.exitCode = 2
}
