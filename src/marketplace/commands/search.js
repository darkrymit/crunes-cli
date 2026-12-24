import { searchMarketplaces } from '../marketplace.js'

export async function handler({ query, format = 'text' }) {
  const results = await searchMarketplaces(query)

  if (format === 'json') {
    process.stdout.write(JSON.stringify(results, null, 2) + '\n')
    return
  }

  if (results.length === 0) {
    console.log(`Nothing found matching "${query}".`)
    return
  }

  for (const { kind, marketplace, name, description } of results) {
    console.log(`${kind}  ${marketplace}@${name}${description ? `  ${description}` : ''}`)
  }
}
