import { loadRegistry } from '../../package/registry.js'
import { show } from '../show.js'

/** `db`, `@lib/db`, `crunes@db`, each with `.connect` or `#connect` behind it. */
const full = reference => {
  const name = reference.replace(/^@?lib\//, '').replace(/^[\w-]+@/, '')
  return `@lib/${/^[\w-]+\./.test(name) ? name.replace('.', '#') : name}`
}

function toData(item) {
  if (item.kind === 'folder') return item.items.filter(i => i.page?.data).map(({ reference, page }) => {
    const { name, key, enabled, description } = page.data
    return { reference, name, key, enabled, description }
  })
  if (item.kind === 'outline') return item.items.map(({ reference, title, description }) => ({ reference, name: title, description }))
  const { members } = item.page.data ?? {}
  if (item.kind === 'page' && item.page.data) return [{ reference: item.reference, ...item.page.data }]
  const found = (members ?? []).filter(m => m.name === item.name).map(m => ({ reference: item.reference, ...m }))
  return found.length ? found : [{ reference: item.reference, title: item.title, description: item.description, text: item.text }]
}

export async function handler({ references = [], format = 'text', ...options }) {
  if (!references.length && !Object.keys((await loadRegistry()).libraries).length) {
    if (format === 'json') process.stdout.write('[]\n')
    else console.log('No libraries installed. See: crunes marketplace browse')
    return
  }
  await show(references.length ? references.map(full) : ['@lib/'], { ...options, format, toData })
}
