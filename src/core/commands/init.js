import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { intro, outro, confirm, cancel, isCancel } from '@clack/prompts';
import { output } from '../../shared/output.js';
import { getConfigPath } from '../config-writer.js';

const EMPTY_CONFIG = JSON.stringify({ runes: {} }, null, 2) + '\n';
const GITIGNORE_CONTENT = '# local overrides (machine-specific, never commit)\nconfig.local.json\nproject.local.json\n\n# run logs\nlogs/\n\n# generated editor types\ntypes/\n\n# local caches, databases and job logs (gitignored by default)\ncaches/\nsqlite/\njobs/\n';

export async function handler({
  yes = false,
  projectRoot = process.cwd(),
  configRoot = projectRoot,
  global = false,
} = {}) {
  const configPath = getConfigPath({ configRoot, global });
  const configDir = dirname(configPath);
  const isNonInteractive = yes || !process.stdout.isTTY;

  if (existsSync(configPath)) {
    if (!yes) {
      if (isNonInteractive) {
        output.error('Config already exists. Use --yes to overwrite.');
        process.exit(1);
      }

      intro('crunes init');
      const overwrite = await confirm({
        message: 'Config already exists. Overwrite?',
        initialValue: false,
      });

      if (!overwrite || isCancel(overwrite)) {
        cancel('Cancelled.');
        return;
      }
    }
  }

  mkdirSync(configDir, { recursive: true });
  writeFileSync(configPath, EMPTY_CONFIG);

  // The store is not a git repository, so it needs no .gitignore scaffold.
  const gitignorePath = join(configDir, '.gitignore');
  if (!global && !existsSync(gitignorePath)) {
    writeFileSync(gitignorePath, GITIGNORE_CONTENT);
  }

  if (!isNonInteractive) {
    outro(`Created ${configPath}`);
  } else {
    output.success(`Created ${configPath}`);
  }
}
