import * as p from '@clack/prompts'
import { output } from '../shared/output.js'
import { scopedPermissions } from '../core/rune-entry.js'
import { expandRules } from '../core/placeholders.js'

function collectAllow(permissions) {
  const all = []
  for (const lifecycle of Object.values(permissions ?? {})) {
    for (const perm of lifecycle?.allow ?? []) {
      if (!all.includes(perm)) all.push(perm)
    }
  }
  return all
}

/** What a rule with placeholders comes to on this machine now; nothing for a rule without any. */
function todayLines(rule, vars) {
  if (!rule.includes('${')) return []
  try {
    const { rules, skipped } = expandRules([rule], { vars, where: 'permissions', kind: 'allow' })
    if (skipped.length) return [`today: nothing, ${skipped[0].name} is not set`]
    return rules.length ? rules.map(filled => `today: ${filled}`) : ['today: nothing']
  } catch (err) {
    return [`today: nothing, ${err.message}`]
  }
}

/** `native` describes the code that runs outside the sandbox, if there is any. */
export function formatConsentScreen(name, manifest, native = '') {
  const lines = []
  for (const [runeKey, rune] of Object.entries(manifest.runes ?? {})) {
    const allow = collectAllow(scopedPermissions(rune))
    if (allow.length === 0) continue
    if (!lines.length) lines.push(`${name} requests the following permissions:\n`)
    lines.push(`  ${runeKey}`)
    for (const perm of allow) {
      if (perm === '*' || perm === '*:*') {
        lines.push(`          * (UNRESTRICTED: allows all filesystem, shell, network, and environment operations)`)
      } else {
        lines.push(`          ${perm}`)
        for (const line of todayLines(perm, rune.vars)) lines.push(`            ${line}`)
      }
    }
    lines.push('')
  }

  if (native) lines.push('This code runs outside the sandbox, with your full access:\n', native)
  return lines.join('\n')
}

/**
 * Asks before a package is installed, once for its permissions and its native code together.
 * Returns 'yes', 'no', or 'unasked' when there was nobody to ask or nothing to ask about: permissions
 * then count as given, but native code does not run before somebody has trusted it.
 */
export async function promptConsent(name, manifest, { yes = false, native = '' } = {}) {
  const screen = formatConsentScreen(name, manifest, native)
  if (yes || !process.stdout.isTTY || !screen) return 'unasked'
  output.note(screen, native ? 'Permissions and code to review' : 'Permissions requested')
  const answer = await p.confirm({ message: native ? 'Allow this, and trust the code to run with your full access?' : 'Allow these permissions?' })
  return !p.isCancel(answer) && answer === true ? 'yes' : 'no'
}

export function diffPermissions(oldConsented, newPluginJson) {
  const added = {}
  for (const [runeKey, rune] of Object.entries(newPluginJson.runes ?? {})) {
    const newPerms = collectAllow(scopedPermissions(rune))
    const oldPerms = oldConsented[runeKey] ?? []
    const newOnes  = newPerms.filter(perm => !oldPerms.includes(perm))
    if (newOnes.length > 0) added[runeKey] = newOnes
  }
  return added
}

/** The same on an update, for new permissions and for native code that changed. */
export async function promptReConsent(name, diff, { yes = false, native = '' } = {}) {
  const lines = []
  for (const [runeKey, perms] of Object.entries(diff)) {
    if (!lines.length) lines.push(`${name} has added new permissions:\n`)
    lines.push(`  ${runeKey}`, ...perms.map(perm => `          ${perm}`), '')
  }
  if (native) lines.push('Code that runs outside the sandbox, with your full access, has changed:\n', native)
  if (yes || !process.stdout.isTTY || !lines.length) return 'unasked'
  output.note(lines.join('\n'), native ? 'Changes to review' : 'New permissions')
  const answer = await p.confirm({ message: native ? 'Allow this, and trust the changed code to run with your full access?' : 'Allow these new permissions?' })
  return !p.isCancel(answer) && answer === true ? 'yes' : 'no'
}
