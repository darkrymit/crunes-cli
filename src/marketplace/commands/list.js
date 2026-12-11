import { listMarketplaces } from '../marketplace.js'

export async function handler({ format = 'text' } = {}) {
  const sources = await listMarketplaces()
  if (format === 'json') {
    process.stdout.write(JSON.stringify(sources, null, 2) + '\n')
    return
  }
  if (sources.length === 0) {
    console.log('No marketplace sources configured.')
    return
  }
  for (const { source, name } of sources) {
    console.log(name ? `${name}  ${source}` : source)
  }
}
