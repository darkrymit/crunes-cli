import * as p from '@clack/prompts'
import { output } from '../shared/output.js'
import { scopedPermissions, blockOf } from '../core/rune-entry.js'
import { isNativeRune } from './native.js'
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

export function formatConsentScreen(pluginName, pluginJson) {
  const lines = [`${pluginName} requests the following permissions:\n`]

  for (const [runeKey, rune] of Object.entries(pluginJson.runes)) {
    const allow = collectAllow(scopedPermissions(rune))
    if (allow.length === 0) continue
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

  const natives = Object.entries(pluginJson.runes).filter(([, rune]) => isNativeRune(rune))
  if (natives.length) {
    lines.push('Native runes — these run outside the sandbox, with your full access:\n')
    for (const [runeKey, rune] of natives) lines.push(`  ${runeKey}  runs ${blockOf(rune, 'run').command}`)
    lines.push('', `They will not run until you review and trust them: crunes plugin trust ${pluginName}`, '')
  }

  if (pluginJson.extension) {
    const { name, host } = pluginJson.extension
    lines.push(`Extension "${name}" — adds functions to runes; ${host} runs outside the sandbox, with your full access.\n`)
    lines.push(`Runes cannot use it until you review and trust it: crunes plugin trust ${pluginName}`, '')
  }

  return lines.join('\n')
}

export async function promptConsent(pluginName, pluginJson, { yes = false } = {}) {
  const isYes = yes || !process.stdout.isTTY
  if (isYes) return true

  output.note(formatConsentScreen(pluginName, pluginJson), 'Permissions requested')

  const answer = await p.confirm({ message: 'Allow these permissions?' })

  if (p.isCancel(answer)) return false
  return answer === true
}

export function diffPermissions(oldConsented, newPluginJson) {
  const added = {}
  for (const [runeKey, rune] of Object.entries(newPluginJson.runes)) {
    const newPerms = collectAllow(scopedPermissions(rune))
    const oldPerms = oldConsented[runeKey] ?? []
    const newOnes  = newPerms.filter(perm => !oldPerms.includes(perm))
    if (newOnes.length > 0) added[runeKey] = newOnes
  }
  return added
}

export async function promptReConsent(pluginName, diff, { yes = false } = {}) {
  const isYes = yes || !process.stdout.isTTY
  if (isYes) return true

  const lines = [`${pluginName} has added new permissions:\n`]
  for (const [runeKey, perms] of Object.entries(diff)) {
    lines.push(`  ${runeKey}`)
    for (const perm of perms) {
      lines.push(`          ${perm}`)
    }
    lines.push('')
  }

  output.note(lines.join('\n'), 'New permissions')

  const answer = await p.confirm({ message: 'Allow these new permissions?' })
  if (p.isCancel(answer)) return false
  return answer === true
}
