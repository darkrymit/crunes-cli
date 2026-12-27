import path from 'node:path'
import { CONFIG_HINT } from '../../core/config.js'
import { collectListRows } from '../../rune/commands/list.js'
import { output } from '../../shared/output.js'

const COMMON_COMMANDS = [
  ['crunes run <key>',        'run a rune'],
  ['crunes permissions show', 'inspect rune permissions'],
  ['crunes docs list',        'browse recipes and reference'],
  ['crunes create <key>',     'scaffold a new rune'],
  ['crunes --help',           'all commands'],
]

function formatRows(pairs) {
  const width = Math.max(...pairs.map(([left]) => left.length))
  return pairs.map(([left, right]) => `  ${left.padEnd(width)}  ${right}`.trimEnd())
}

/**
 * First-contact view for bare `crunes` (no command, no --help):
 * shows the runes available here and the most common commands.
 */
export async function homeHandler({ projectRoot = process.cwd(), configRoot = projectRoot } = {}) {
  let rows, rootless
  try {
    ({ rows, rootless } = await collectListRows({ projectRoot, configRoot }))
  } catch (err) {
    output.error(`Config unreadable: ${err.message}`)
    output.info(CONFIG_HINT)
    process.stdout.write('\nCommon commands\n' + formatRows(COMMON_COMMANDS).join('\n') + '\n')
    process.exit(1)
  }

  const lines = []
  const folder = path.basename(projectRoot) || projectRoot

  if (rows.length > 0) {
    lines.push(rootless ? 'No project config here (global runes available)' : `Runes here (${folder})`)
    const pairs = rows.map(r => {
      const tag = r.layer === 'plugin' ? ' (plugin)' : r.layer === 'global' ? ' (global)' : ''
      const desc = (r.description || r.name || '').trim()
      return [r.key, `${desc}${tag}`.trim()]
    })
    lines.push(...formatRows(pairs))
    if (rootless) lines.push('', '  Run `crunes init` to start a project config in this folder.')
  } else if (rootless) {
    lines.push('No project config or runes here yet.')
    lines.push(...formatRows([
      ['crunes init',                       'create .crunes/config.json in this folder'],
      ['crunes create <key>',               'scaffold your first rune'],
      ['crunes docs read recipes/first-rune', 'walk through creating a rune'],
      ['crunes --help',                     'all commands'],
    ]))
    process.stdout.write(lines.join('\n') + '\n')
    return
  } else {
    lines.push(`No runes configured in ${folder} yet. Run \`crunes create <key>\` to add one.`)
  }

  lines.push('', 'Common commands', ...formatRows(COMMON_COMMANDS))
  process.stdout.write(lines.join('\n') + '\n')
}
