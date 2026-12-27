import * as p from '@clack/prompts'
import { fail, output } from '../../shared/output.js'
import { resolveFromMarketplace } from '../../marketplace/marketplace.js'
import { installPackage } from '../install.js'

function parseInstallArg(arg) {
  const idx = arg.indexOf('@')
  if (idx === -1) return null
  return [arg.slice(0, idx), arg.slice(idx + 1)]
}

/** What became of a package that was installed or updated, and of the libraries that came with it. */
export function reportInstalled(kind, { name, version, needsTrust, libraries = [] }, done) {
  done(`${name}@${version}`)
  if (needsTrust) output.warn(`${name} has code that runs outside the sandbox. It stays off until you review and trust it: crunes ${kind} trust ${name}`)
  for (const library of libraries) {
    if (library.installed) reportInstalled('library', library, what => output.success(`Installed the library it needs: ${what}`))
    else output.warn(`The library ${library.name}, which it needs, was not installed${library.error ? `: ${library.error}` : ''}. Install it with: crunes library install ${library.name}`)
  }
}

export async function handler({ kind = 'plugin', source, sources, projectRoot, configRoot, yes, global = false }) {
  const list = sources?.length ? sources : (source ? [source] : [])
  const parsed = list.map(s => ({ source: s, parts: parseInstallArg(s) }))
  const bad = parsed.find(p => !p.parts)
  if (bad) {
    fail(`Use <marketplace>@<name> format (e.g. crunes@db) — got "${bad.source}"`, { status: 2 })
  }

  output.intro(list.length > 1 ? `Installing ${list.length} ${kind === 'library' ? 'libraries' : 'plugins'}…` : `Installing ${kind}…`)

  let failed = 0
  for (const { source: src, parts } of parsed) {
    let result
    try {
      const { resolvedSource, ...offered } = await resolveFromMarketplace(...parts, kind)
      result = await installPackage(resolvedSource, configRoot ?? projectRoot, offered, { yes, global })
    } catch (err) {
      if (list.length === 1) fail(`Installation failed: ${err.message}`)
      output.error(`Failed to install ${src}: ${err.message}`)
      failed++
      continue
    }

    if (!result.installed) {
      if (list.length === 1) {
        output.cancel('Installation cancelled.')
        process.exit(0)
      }
      output.warn(`Installation of ${src} cancelled.`)
      continue
    }
    reportInstalled(kind, result, what => (list.length === 1 ? output.outro(`Installed ${what}`) : output.success(`Installed ${what}`)))
  }

  if (list.length > 1) {
    if (failed > 0) process.exit(1)
    output.outro('Done.')
  }
}
