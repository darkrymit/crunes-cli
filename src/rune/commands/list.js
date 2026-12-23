import Table from 'cli-table3';
import { loadConfig, CONFIG_HINT, enabledPluginKeys, LAYER, PLUGIN_LAYERS, ROOTLESS } from '../../core/config.js'
import { enumerateRunes } from '../enumerate.js'
import { output, useColor } from '../../shared/output.js';

/**
 * Rune rows with the config layer each one came from. Runes contributed by a
 * plugin have no config layer and are labelled `plugin`.
 */
export async function collectListRows({ projectRoot = process.cwd(), configRoot, global = false } = {}) {
  const config = loadConfig(configRoot ?? projectRoot)
  if (global) {
    config.plugins = Object.fromEntries(
      enabledPluginKeys(config).filter(key => config[PLUGIN_LAYERS][key] === 'global').map(key => [key, true]))
  }
  const entries = await enumerateRunes(config)
  const rows = entries.map(entry => ({
    ...entry,
    layer: config.runes?.[entry.key] ? (config.runes[entry.key][LAYER] ?? 'project') : 'plugin',
  }))
  return {
    rows: global ? rows.filter(r => r.layer === 'global' || r.layer === 'plugin') : rows,
    rootless: config[ROOTLESS] === true,
  }
}

export async function handler({
  format = 'md',
  plain = false,
  projectRoot = process.cwd(),
  configRoot = projectRoot,
  global = false,
} = {}) {
  let entries, rootless;
  try {
    ({ rows: entries, rootless } = await collectListRows({ projectRoot, configRoot, global }));
  } catch (err) {
    output.error(`Config unreadable: ${err.message}`);
    output.info(CONFIG_HINT);
    process.exit(1);
  }

  if (format === 'json') {
    process.stdout.write(JSON.stringify(entries, null, 2) + '\n');
    return;
  }

  if (entries.length === 0) {
    process.stdout.write('No runes configured. Run `crunes create <key>` to add one.\n');
    return;
  }

  // A run-block rune names how it runs beside where it lives; native means unsandboxed.
  const shownSource = ({ source, runtime }) =>
    runtime ? `${source} (${runtime === 'isolate' ? 'isolate' : `${runtime}, native`})` : source;

  if (plain || !process.stdout.isTTY) {
    for (const { key, name, description, source, runtime, layer } of entries) {
      process.stdout.write(`${key}\t${name ?? ''}\t${description ?? ''}\t${shownSource({ source, runtime })}\t${layer}\n`);
    }
    return;
  }

  if (rootless) {
    process.stdout.write('no project config — global only\n');
  }

  const table = new Table({
    head: ['Key', 'Name', 'Description', 'Source', 'Layer'],
    style: useColor() ? { head: ['cyan'] } : { head: [], border: [] },
  });

  for (const { key, name, description, source, runtime, layer } of entries) {
    table.push([key, name ?? '', description ?? '', shownSource({ source, runtime }), layer]);
  }

  process.stdout.write(table.toString() + '\n');
}
