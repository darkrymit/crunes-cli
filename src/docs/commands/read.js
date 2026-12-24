import { show } from '../show.js'

export const handler = ({ references, ...options }) => show(references, options)
