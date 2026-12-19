// A permission denial names the grant it wanted but not where to put it, which leaves
// the reader with an exact string and nowhere to write it. These helpers turn a denial
// message into the config edit that resolves it.

const UNGRANTED = /^'([a-z]+(?:\.[a-z]+)*):([\s\S]*)' is not permitted\.$/
const UNSCANNABLE = /^Cannot scan command: /

/** The folder around a blocked file, or null when that is the whole project, a disk or a parent folder. */
function folderOf(value) {
  const path = value.replace(/\\/g, '/')
  const folder = path.slice(0, Math.max(0, path.lastIndexOf('/')))
  const inside = folder.split('/').filter(part => part && !/^(\.{1,2}|~|@.*|[a-z]:)$/i.test(part))
  return inside.length > 0 && !/[*?]/.test(path) ? folder : null
}

/**
 * Returns remediation lines for a permission denial, or null when the message is not one.
 * @param {string} message the error message as thrown
 * @param {{ key: string, lifecycle?: string, configLayers: string }} ctx
 */
export function permissionHint(message, { key, lifecycle = 'run', configLayers }) {
  const text = String(message ?? '').trim()

  // An unscannable command is refused outright; no grant overrides it, so offering
  // one would send the reader to write config that cannot help.
  if (UNSCANNABLE.test(text)) {
    return [
      '',
      '  This construct cannot be split into command positions, so it cannot be permission-checked.',
      '  No grant overrides this — rewrite the command as plain invocations, or move the logic into',
      '  the rune and call the programs directly.',
    ].join('\n')
  }

  const m = UNGRANTED.exec(text)
  if (!m) return null

  const [, capability, value] = m
  const token = `${capability}:${value}`
  const replFlag = lifecycle === 'repl' ? ' --repl' : ''
  const folder = capability.startsWith('fs.') ? folderOf(value) : null
  const lines = [
    '',
    folder ? '  Allow this file, or everything in its folder, with one of:' : `  Grant this permission with:`,
    '',
    `    crunes config allow ${key} '${token}'${replFlag}`,
    ...(folder ? [`    crunes config allow ${key} '${capability}:${folder}/**'${replFlag}`] : []),
    '',
    `  Looked in: ${configLayers}.`,
  ]

  if (capability === 'shell.run') {
    lines.push(`  Every command in a pipeline needs its own grant — \`crunes shell explain '<command>'\` lists them.`)
  }
  if (capability === 'fs.glob') {
    lines.push(`  fs.glob grants match the pattern string exactly; only \`fs.glob:*\` is a wildcard.`)
  }
  if (lifecycle === 'repl') {
    lines.push(`  "repl" grants are separate from "run" — neither inherits from the other.`)
  }

  return lines.join('\n')
}
