import { removeMarketplace } from '../marketplace.js'
import { fail } from '../../shared/output.js'

export async function handler({ url }) {
  try {
    await removeMarketplace(url)
    console.log(`Marketplace "${url}" removed.`)
  } catch (err) {
    fail(err.message)
  }
}
