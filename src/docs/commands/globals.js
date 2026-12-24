import { readApi } from '../catalog.js'
import { apiData, show } from '../show.js'

export function handler({ references = [], ...options }) {
  const { globals } = readApi()
  /** A group such as `web`, a name such as `fetch`, and the full references of `docs read`. */
  const full = given => {
    const reference = given.replace(/^([\w-]+)\./, (all, name) => globals.some(g => g.name === name) ? `${name}#` : all)
    if (reference.startsWith('globals')) return reference
    return reference.includes('*') || globals.some(g => g.name === reference.split('#')[0]) ? `globals/${reference}` : `globals.${reference}`
  }
  return show(references.length ? references.map(full) : ['globals/'], { ...options, toData: apiData(globals) })
}
