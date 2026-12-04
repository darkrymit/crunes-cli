import { updateMarketplace, listMarketplaces } from '../marketplace.js'

export async function handler({ url }) {
  try {
    if (url) {
      await updateMarketplace(url)
      console.log(`Marketplace "${url}" updated.`)
    } else {
      const sources = await listMarketplaces()
      if (sources.length === 0) {
        console.log('No marketplaces configured.')
        return
      }
      for (const { name } of sources) {
        try {
          await updateMarketplace(name)
          console.log(`Updated: ${name}`)
        } catch (err) {
          console.error(`Warning: could not update "${name}": ${err.message}`)
        }
      }
    }
  } catch (err) {
    console.error(`Error: ${err.message}`)
    process.exit(1)
  }
}
