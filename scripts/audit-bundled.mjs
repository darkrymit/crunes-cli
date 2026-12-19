// Fails when a package users receive has a known hole. Most libraries are bundled into dist/ and
// listed as devDependencies, so `npm audit --omit=dev` does not see them. The build records what
// it bundled; this compares that list, plus what npm installs beside crunes, with `npm audit`.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const LIST = 'node_modules/.cache/crunes/bundled-packages.json'

function npm(args) {
  const { stdout, stderr, error } = spawnSync(`npm ${args}`, { encoding: 'utf8', shell: true, maxBuffer: 64 * 1024 * 1024 })
  try { return JSON.parse(stdout) } catch { throw error ?? new Error(`npm ${args} gave no report: ${stderr || stdout}`) }
}

let bundled
try {
  bundled = new Set(JSON.parse(readFileSync(LIST, 'utf8')))
} catch {
  console.error(`${LIST} is missing. Run \`npm run build\` first.`)
  process.exit(2)
}

const report = npm('audit --json')
if (!report.vulnerabilities) {
  console.error(`npm audit failed: ${report.message ?? JSON.stringify(report.error ?? report)}`)
  process.exit(2)
}
const installed = npm('audit --omit=dev --json').vulnerabilities ?? {}

const found = []
for (const [name, { severity, nodes, via }] of Object.entries(report.vulnerabilities)) {
  const where = nodes.some(node => bundled.has(node)) ? 'bundled' : installed[name] ? 'installed beside crunes' : null
  if (where) found.push({ name, severity, where, reasons: via.map(v => typeof v === 'string' ? `through ${v}` : `${v.title} ${v.url}`) })
}

for (const { name, severity, where, reasons } of found) {
  console.error(`${name} (${severity}, ${where})`)
  for (const reason of reasons) console.error(`  ${reason}`)
}
console.log(`${bundled.size} bundled packages checked, ${found.length} with known holes.`)
process.exit(found.length ? 1 : 0)
