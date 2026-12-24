## Example

Store rows in a database of this project and read them back.

```javascript
import { sqlite, crypt, section } from '@utils'

export async function run() {
  // Scoped SQLite operations
  const db = await sqlite.open('@local-sqlite', 'my-database');
  await db.exec('CREATE TABLE IF NOT EXISTS logs (id TEXT PRIMARY KEY, msg TEXT)');
  await db.exec('INSERT INTO logs VALUES (?, ?)', [crypt.uuid(), 'Rune executed!']);
  const rows = await db.query('SELECT * FROM logs');
  await db.close();

  return [
    section.create('db-logs', {
      type: 'markdown',
      content: rows.map(r => `- [${r.id}]: ${r.msg}`).join('\n')
    })
  ];
}
```
