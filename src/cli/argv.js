const GLOBAL_VALUED = new Set(['--cwd', '--ccd'])
const GLOBAL_BOOL = new Set(['-p', '--plain', '-y', '--yes', '--verbose'])
const PASSTHROUGH_CMDS = new Set(['run', 'repl', 'bench'])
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
      // First non-flag token after run/repl/bench is `<rune>`; keep everything from here verbatim.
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

function levenshtein(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i])
  for (let j = 1; j <= b.length; j++) dp[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost)
    }
  }
  return dp[a.length][b.length]
}

/**
 * Returns the closest candidate within a small edit distance, or `null`.
 */
export function closestMatch(input, candidates) {
  let best = null
  let bestDist = Infinity
  const maxDist = Math.max(2, Math.floor(input.length / 2))
  for (const c of candidates) {
    const d = levenshtein(input, c)
    if (d < bestDist && d <= maxDist) {
      bestDist = d
      best = c
    }
  }
  return best
}
