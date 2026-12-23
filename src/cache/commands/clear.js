import { clearAllCacheBuckets, clearCacheBucket } from '../index.js'

const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

export async function handler({ id, projectDir, plugin }) {
  if (id === undefined) {
    const { removed, buckets } = await clearAllCacheBuckets(projectDir, { plugin })
    if (buckets === 0) console.log('No cache buckets.')
    else if (removed === 0) console.log(`No expired keys in ${count(buckets, 'cache bucket')}.`)
    else console.log(`Removed ${count(removed, 'expired key')}. Looked in ${count(buckets, 'cache bucket')}.`)
    return
  }

  let result
  try {
    result = await clearCacheBucket(id, projectDir, { plugin })
  } catch (err) {
    console.error(`Error: ${err.message}`)
    process.exit(1)
  }
  if (result.removed === 0) {
    console.log(`No expired keys in "${result.name}".`)
  } else {
    console.log(`Removed ${count(result.removed, 'expired key')} from "${result.name}".`)
  }
}
