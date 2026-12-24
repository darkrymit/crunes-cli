## Example

Read one file and write another.

```javascript
import { fs, section } from '@utils'

export async function run() {
  // Read and write files relative to the project root
  const content = await fs.read('src/components/Button.jsx');
  await fs.write('dist/output.txt', 'Hello Sandbox!');
  return [
    section.create('fs-result', {
      type: 'markdown',
      content: 'File written successfully!'
    })
  ];
}
```
