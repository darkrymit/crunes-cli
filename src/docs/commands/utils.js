import { readApi } from '../catalog.js'
import { apiData, show } from '../show.js'

/** `fs`, `fs.stat`, `fs#`, `*` and the full references of `docs read`. */
const full = reference => /^(utils\/|[\w-]+\.)/.test(reference) ? reference : `utils/${reference}`

export const handler = ({ references = [], ...options }) =>
  show(references.length ? references.map(full) : ['utils/'], { ...options, toData: apiData(readApi().utils) })
