import { openCatalog } from '../catalog.js'
import { search } from '../search.js'

export async function handler({ words, format = 'text', limit, projectRoot, configRoot }) {
  const found = await search(words.join(' '), await openCatalog({ projectRoot, configRoot }), limit)
  if (format === 'json') return void process.stdout.write(JSON.stringify(found, null, 2) + '\n')
  if (!found.length) return void console.log(`Nothing fits "${words.join(' ')}". See all there is with: crunes docs list`)
  const width = Math.min(44, Math.max(...found.map(f => f.reference.length)))
  for (const { reference, description } of found) console.log(`${reference.padEnd(width)}  ${description}`.trimEnd())
}
