## Example

Remember a value for a minute.

```javascript
import { cache, section } from '@utils'

export async function run() {
  const projectCache = await cache.open('@local-cache');
  await projectCache.set('last-run', Date.now(), 60); // 60s TTL
  const lastRun = await projectCache.get('last-run');
  return [
    section.create('cache-result', {
      type: 'markdown',
      content: `Last run timestamp: ${lastRun}`
    })
  ];
}
```
