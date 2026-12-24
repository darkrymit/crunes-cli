import { show } from '../show.js'

/** A page gives its outline here. What already says how much it is, is taken as it is. */
const oneLevel = reference => reference.includes('#') || /\/$|^[\w-]+\.[^/]+$/.test(reference) ? reference : `${reference}#`

/** One level deeper than what is named. Without references, the index. */
export const handler = ({ references = [], ...options }) => show(references.length ? references.map(oneLevel) : ['/'], options)
