import { addMarketplace } from '../marketplace.js'
import { fail } from '../../shared/output.js'

export async function handler({ url }) {
  try {
    await addMarketplace(url)
    console.log(`Marketplace "${url}" added.`)
  } catch (err) {
    fail(err.message)
  }
}
