import { join, isAbsolute } from 'node:path'

/** A block written as a string is shorthand for { command }. */
export function blockOf(entry, name) {
  const block = entry?.[name]
  if (block == null) return null
  return typeof block === 'string' ? { command: block } : block
}

/** A `run` as the list of blocks it starts, one after the other. */
export function runBlocks(run) {
  return (Array.isArray(run) ? run : run == null ? [] : [run]).map(b => (typeof b === 'string' ? { command: b } : b))
}

/** The commands of an inline schema that have a `run` of their own, as `{ path, run }`. */
export function commandRuns(node, path = []) {
  return (node?.commands ?? []).flatMap(c => {
    const at = [...path, c.name]
    return c.run != null ? [{ path: at, run: c.run }] : commandRuns(c, at)
  })
}

/** Whether every command has a `run` of its own, so that the rune itself needs none. */
export function allCommandsRun(node) {
  return node?.commands?.length > 0 && node.commands.every(c => c.run != null || allCommandsRun(c))
}

/**
 * An entry's block grants in the mode-scoped shape the permission engine and plugin consent
 * read — { run: { allow, deny }, repl: { allow, deny } } — with only the blocks that grant.
 */
export function scopedPermissions(entry) {
  const out = {}
  for (const mode of ['run', 'repl']) {
    const permissions = blockOf(entry, mode)?.permissions
    if (permissions) out[mode] = permissions
  }
  return Object.keys(out).length ? out : undefined
}

/** The isolate module a mode block names, resolved against base, or null. */
export function blockModule(entry, mode, base) {
  const command = blockOf(entry, mode)?.command
  if (!command) return null
  return isAbsolute(command) ? command : join(base, command)
}
