// THIS FILE MUST DECLARE ZERO IMPORTS: utils-bootstrap.js takes it into the sandbox bundle.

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
