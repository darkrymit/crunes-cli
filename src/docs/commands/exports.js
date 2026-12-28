import { show } from '../show.js'

const kebab = s => s.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase()

/** `args`, `run`, `argsRepl` / `args-repl`, `*` and the full references of `docs read`. */
const full = reference => reference.startsWith('exports/') ? reference : `exports/${kebab(reference)}`

export const handler = ({ references = [], ...options }) =>
  show(references.length ? references.map(full) : ['exports/'], options)
