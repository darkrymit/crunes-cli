const GLOBAL_VALUED = new Set(['--cwd', '--ccd'])
const GLOBAL_BOOL = new Set(['-p', '--plain', '-y', '--yes', '--verbose'])
const PASSTHROUGH_CMDS = new Set(['run', 'repl'])
const COMMAND_VALUED = new Set(['--format', '-s', '--section', '--runs'])

/**
 * Hoists global flags (`--cwd`, `--ccd`, `-p/--plain`, `-y/--yes`, `--verbose`)
 * to the front of argv so they work anywhere before the rune key (or on any
 * subcommand), while leaving everything from `<rune>` onward untouched. `-v` after a
 * command is hoisted as `--verbose`.
 */
export function hoistGlobalFlags(argv) {
  if (argv.length <= 2) return argv
  const prefix = argv.slice(0, 2)
  const rest = argv.slice(2)

  const globals = []
  const body = []
  let sawCmd = null

  for (let i = 0; i < rest.length; i++) {
    const tok = rest[i]

    if (tok === '--' || sawCmd === 'completions') {
      body.push(...rest.slice(i))
      break
    }

    // After a command -v means --verbose; alone, or before one, it is --version.
    if (tok === '-v' && sawCmd) {
      globals.push('--verbose')
      continue
    }

    if (GLOBAL_BOOL.has(tok)) {
      globals.push(tok)
      continue
    }

    if (GLOBAL_VALUED.has(tok)) {
      globals.push(tok)
      if (i + 1 < rest.length) globals.push(rest[++i])
      continue
    }

    if (tok.startsWith('--cwd=') || tok.startsWith('--ccd=')) {
      globals.push(tok)
      continue
    }

    if (sawCmd && PASSTHROUGH_CMDS.has(sawCmd)) {
      if (COMMAND_VALUED.has(tok)) {
        body.push(tok)
        if (i + 1 < rest.length) body.push(rest[++i])
        continue
      }
      if (tok.startsWith('-')) {
        body.push(tok)
        continue
      }
      // First non-flag token after run/repl is `<rune>`; keep everything from here verbatim.
      body.push(...rest.slice(i))
      break
    }

    if (!sawCmd && !tok.startsWith('-')) {
      sawCmd = tok
    }
    body.push(tok)
  }

  return [...prefix, ...globals, ...body]
}
