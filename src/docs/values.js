import { existsSync } from 'node:fs'
import pkg from '../../package.json' with { type: 'json' }
import { getConfigPath } from '../core/config-writer.js'
import { loadConfig } from '../core/config.js'
import { scopedPermissions } from '../core/rune-entry.js'
import { CAPABILITIES } from '../rune/permissions/grant-advice.js'
import { flattenCommands, positionalSpecs } from './help-render.js'
import { open } from './template.js'

// What a page may ask for when it is read. Each value is found out only when a page names it.

/** What an entry allows. That of a plugin's rune may add to what the plugin has: `allow+`. */
const grantsOf = entry => [...new Set(Object.values(scopedPermissions(entry) ?? {}).flatMap(p => [...(p.allow ?? []), ...(p['allow+'] ?? [])]))]

const KINDS = [...new Set(CAPABILITIES.map(name => name.split('.')[0]))]
/** The kinds of permission a rule is about; `*` is about all of them. */
const kindsOf = grant => /^\*(:\*)?$/.test(grant) ? KINDS : [grant.split('.')[0]]

/** The commands of a rune by name, each with its own below it, so that a page can ask for one. */
const commandsByName = (commands, prefix) => open(Object.fromEntries((commands ?? []).map(command => [command.name, {
  usage: [prefix, command.name, positionalSpecs(command)].filter(Boolean).join(' '),
  description: command.description ?? '',
  options: optionsByName(command.options),
  commands: commandsByName(command.commands, `${prefix} ${command.name}`),
}])))

const optionsByName = options => open(Object.fromEntries((options ?? []).map(({ flags, description, def }) =>
  [/--(?:no-)?([\w-]+)/.exec(flags)?.[1] ?? flags.replace(/^-+/, ''), { flags, description: description ?? '', ...(def !== undefined && { default: def }) }])))

async function latestFailures({ projectRoot }, wanted, count = 5) {
  const { readHistory } = await import('../history/index.js')
  const { result, shownRune, when } = await import('../history/commands/list.js')
  return (await readHistory({ cwd: projectRoot, failed: true, limit: 100 })).filter(wanted).slice(0, count)
    .map(run => ({ when: when(run.at), rune: shownRune(run), result: result(run), id: run.pid }))
}

/** Everything a page can use, by the outermost name. `owner` is the plugin whose page it is. */
const PROVIDERS = {
  version: () => pkg.version,

  /** The project, or false in a folder without one. */
  project: ({ configRoot }) => {
    const file = getConfigPath({ configRoot, layer: 'project' })
    return existsSync(file) && { config: file }
  },

  /** Why the config cannot be read, or false. */
  configProblem: ({ configRoot }) => {
    try { loadConfig(configRoot); return false } catch (err) { return err.message }
  },

  /** The config files of each layer, the strongest last. */
  layers: ({ configRoot }) => ['global', 'project', 'local'].map(name => {
    const file = getConfigPath({ configRoot, layer: name })
    return { name, file, exists: existsSync(file) }
  }),

  /** The runes of the config by the kind of permission they have, such as `granted.fs`. */
  granted: ({ configRoot }) => {
    const granted = {}
    let config
    try { config = loadConfig(configRoot) } catch { return open({}) }
    for (const [key, entry] of Object.entries(config.runes ?? {})) {
      const grants = grantsOf(entry)
      for (const kind of new Set(grants.flatMap(kindsOf))) (granted[kind] ??= []).push({ key, allow: grants.filter(grant => kindsOf(grant).includes(kind)) })
    }
    return open(granted)
  },

  /** The latest runs of this folder that failed, and those that a missing permission stopped. */
  failed: context => latestFailures(context, () => true),
  denied: context => latestFailures(context, run => run.code === 'PERMISSION_DENIED'),

  /** The packages turned on here. */
  packages: async ({ configRoot }) => {
    const { enabledPackages } = await import('./catalog.js')
    return enabledPackages(configRoot)
  },

  /** The runes of the plugin this page belongs to, by name, as they are in this project: those it names. */
  rune: async ({ owner, projectRoot, configRoot }, named) => {
    if (!owner) throw new Error('{{rune}} is for the pages of a plugin')
    const { resolveRuneDocs } = await import('./commands/rune.js')
    const config = loadConfig(configRoot)
    const runes = {}
    for (const name of Object.keys(owner.manifest.runes ?? {})) {
      if (!named.has('') && !named.has(name)) continue
      const key = `${owner.name}:${name}`
      const docs = await (owner.known[name] ??= resolveRuneDocs(config, `${owner.key}:${name}`, projectRoot, configRoot, { only: 'run' }))
      if (docs.schemaError) throw new Error(`the arguments of ${name} are unknown: ${docs.schemaError}`)
      runes[name] = {
        key, description: docs.description ?? '', vars: open(docs.vars ?? {}), allow: docs.allow ?? [],
        commands: commandsByName(docs.schema?.commands, key), options: optionsByName(docs.schema?.options),
      }
    }
    return runes
  },
}

/**
 * The values for the given names. A name that is none of them belongs to the page, such as the field
 * of a list. It may also be called like one of these, so one that fails is an error only when used.
 */
export async function valuesFor(names, context) {
  const values = {}
  /** By the first part of a name, what stands after it: `knowledge-base` for `rune.knowledge-base.key`, and nothing for `rune` alone. */
  const named = Map.groupBy([...names].map(name => name.split('.')), ([first]) => first)
  for (const [name, uses] of named) {
    if (!Object.hasOwn(PROVIDERS, name)) continue
    try {
      values[name] = await PROVIDERS[name](context, new Set(uses.map(([, second = '']) => second)))
    } catch (err) {
      Object.defineProperty(values, name, { get() { throw err } })
    }
  }
  return values
}
