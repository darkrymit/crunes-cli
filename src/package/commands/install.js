import * as p from '@clack/prompts'
import { output } from '../../shared/output.js'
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

export async function handler({ kind = 'plugin', source, projectRoot, configRoot, yes, global = false }) {
  const parts = parseInstallArg(source)
  if (!parts) {
    output.cancel('Use <marketplace>@<name> format (e.g. crunes@db)')
    process.exit(1)
  }

  output.intro(`Installing ${kind}…`)

  let result
  try {
    const { resolvedSource, ...offered } = await resolveFromMarketplace(...parts, kind)
    result = await installPackage(resolvedSource, configRoot ?? projectRoot, offered, { yes, global })
  } catch (err) {
    output.cancel(`Installation failed: ${err.message}`)
    process.exit(1)
  }

  if (!result.installed) {
    output.cancel('Installation cancelled.')
    process.exit(0)
  }
  reportInstalled(kind, result, what => output.outro(`Installed ${what}`))
}
