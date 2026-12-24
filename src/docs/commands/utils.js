import utilsApiData from '../generated/utils-api.json' assert { type: 'json' }
import { walk } from '../ts-walker.js'
import { formatNode } from '../ts-formatter.js'
import { output } from '../../shared/output.js'
import { installedExtensions } from '../../plugin/extension.js'

const ALL_NAMESPACES = walk(utilsApiData)

// The index is one line per namespace; a multi-paragraph description would
// otherwise break the list apart, so only the first paragraph is shown here.
function summarize(description) {
  return (description ?? '').split(/\n\s*\n/)[0].replace(/\s+/g, ' ').trim()
}

/** The extensions of installed plugins, in the shape `--format json` shows. */
async function extensionNodes(configRoot) {
  // Without a readable config or registry the functions of crunes itself are still worth showing.
  const installed = await installedExtensions(configRoot).catch(() => [])
  return installed.map(({ name, pluginKey, enabled, extension }) => ({
    kind: 'extension', name, description: extension.description ?? '', plugin: pluginKey, enabled,
    functions: Object.entries(extension.functions).map(([fn, usage]) => ({ name: fn, usage })),
  }))
}

function formatExtension({ name, description, plugin, enabled, functions }) {
  return [
    `${name} (from the plugin ${plugin})`,
    ...(description ? [`  ${description}`] : []),
    ...(enabled ? [] : [`  Not turned on here: crunes plugin enable ${plugin}`]),
    '',
    ...functions.map(({ usage }) => `  ${usage}`),
  ].join('\n')
}

function formatIndex(namespaces, extensions) {
  const lines = ['Available utils namespaces:', '']
  for (const ns of namespaces) {
    lines.push(`  ${ns.name}  ${summarize(ns.description)}`.trimEnd())
  }
  if (extensions.length) {
    lines.push('', 'From plugins:', '')
    for (const { name, description, plugin } of extensions) lines.push(`  ${name}  ${summarize(description)} (${plugin})`.replace(/ {2,}\(/, '  ('))
  }
  return lines.join('\n')
}

export async function handler({ namespaces = [], format = 'text', configRoot = process.cwd() } = {}) {
  let anyFailed = false

  const known = ns => ALL_NAMESPACES.some(({ name }) => name === ns)
  const extensions = namespaces.every(known) && namespaces.length ? [] : await extensionNodes(configRoot)
  const enabled = extensions.filter(extension => extension.enabled)

  const targets = namespaces.length === 0
    ? [...ALL_NAMESPACES, ...enabled]
    : namespaces.map(name => {
        const ns = [...ALL_NAMESPACES, ...enabled, ...extensions].find(n => n.name === name)
        if (!ns) { output.warn(`Unknown utils namespace: "${name}"`); anyFailed = true }
        return ns
      }).filter(Boolean)

  if (format === 'json') {
    process.stdout.write(JSON.stringify(targets, null, 2) + '\n')
  } else {
    if (namespaces.length === 0) {
      process.stdout.write(formatIndex(ALL_NAMESPACES, enabled) + '\n')
    } else {
      const blocks = targets.map(ns => ns.kind === 'extension' ? formatExtension(ns) : formatNode(ns))
      if (blocks.length > 0) process.stdout.write(blocks.join('\n\n') + '\n')
    }
  }

  if (anyFailed) process.exit(1)
}
