/**
 * What a marketplace offers. `list` is where each kind is kept: in .crunes-package/marketplace.json, in the registry
 * of installed packages, and in the config that turns it on.
 */
export const KINDS = {
  /** Gives runes to run, and templates to start from. */
  plugin: { list: 'plugins' },
  /** Gives runes functions to import, as `@lib/<name>`. */
  library: { list: 'libraries' },
}

export const listOf = kind => KINDS[kind].list

/** A package's own name, without its marketplace. */
export const shortName = key => key.slice(key.indexOf('@') + 1)

/** The full names of the libraries a package needs; one named alone is from its own marketplace. */
export function neededLibraries(packageKey, manifest) {
  const marketplace = packageKey.slice(0, packageKey.indexOf('@'))
  return (manifest.libraries ?? []).map(name => name.includes('@') ? name : `${marketplace}@${name}`)
}
