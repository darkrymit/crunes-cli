import { searchMarketplaces } from '../marketplace.js'

export async function handler({ query, format = 'text' }) {
  const results = await searchMarketplaces(query)

  if (format === 'json') {
    process.stdout.write(JSON.stringify(results, null, 2) + '\n')
    return
  }

  if (results.length === 0) {
    console.log(`No plugins found matching "${query}".`)
    return
  }

  for (const plugin of results) {
    const desc = plugin.description ? `  ${plugin.description}` : ''
    console.log(`${plugin.name}${plugin.version ? `@${plugin.version}` : ''}${desc}`)
    if (plugin.source) console.log(`    ${plugin.source}`)
  }
}
