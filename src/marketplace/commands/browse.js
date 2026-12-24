import { searchMarketplaces } from '../marketplace.js'

export async function handler({ format = 'md' }) {
  const results = await searchMarketplaces('')

  if (results.length === 0) {
    console.log('No packages found in configured marketplaces.')
    return
  }

  if (format === 'json') {
    console.log(JSON.stringify(results, null, 2))
    return
  }

  let currentMarketplace = null
  for (const { kind, marketplace, name, description } of results) {
    if (marketplace !== currentMarketplace) {
      currentMarketplace = marketplace
      console.log(`\n${currentMarketplace}`)
    }
    console.log(`  ${kind}  ${name}${description ? `  — ${description}` : ''}`)
  }
}
