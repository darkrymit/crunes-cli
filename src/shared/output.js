import chalk from 'chalk';
import * as clack from '@clack/prompts';

let _plain = false;
let _json = false;
export let isVerbose = false;

export function isPlain() { return _plain; }

export function useColor() {
  if (_plain) return false;
  if (process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== '') return false;
  if (process.env.CLICOLOR_FORCE !== undefined && process.env.CLICOLOR_FORCE !== '0' && process.env.CLICOLOR_FORCE !== '') return true;
  return !!process.stdout.isTTY;
}

export function configure({ plain = false, verbose = false, json = false } = {}) {
  _plain = plain;
  _json = json;
  isVerbose = verbose;
  if (!useColor()) chalk.level = 0;
}

export const sym = {
  ok:   () => _plain ? '[ok]'   : chalk.green('✓'),
  err:  () => _plain ? '[err]'  : chalk.red('✗'),
  warn: () => _plain ? '[warn]' : chalk.yellow('⚠'),
  info: () => _plain ? '[info]' : chalk.blue('ℹ'),
};

export const output = {
  header(label) {
    if (_plain) {
      console.log(`=== ${label} ===`);
    } else {
      console.log(chalk.dim('─'.repeat(40)));
      console.log(chalk.bold(label));
    }
  },
  success(msg) {
    console.log(`${sym.ok()} ${msg}`);
  },
  error(msg) {
    console.error(`${sym.err()} ${msg}`);
  },
  warn(msg) {
    console.warn(`${sym.warn()} ${msg}`);
  },
  info(msg) {
    console.log(`${sym.info()} ${msg}`);
  },
  // clack draws its frame with box characters and knows nothing about --plain, whose
  // contract is "no box-drawing". Under --plain these degrade to ordinary lines.
  intro(msg) {
    if (_plain) console.log(`${sym.info()} ${msg}`);
    else clack.intro(msg);
  },
  outro(msg) {
    if (_plain) console.log(`${sym.ok()} ${msg}`);
    else clack.outro(msg);
  },
  cancel(msg) {
    if (_plain) console.error(`${sym.err()} ${msg}`);
    else clack.cancel(msg);
  },
  note(body, title) {
    if (_plain) {
      console.log(`=== ${title} ===`);
      console.log(body);
    } else {
      clack.note(body, title);
    }
  },
  log: {
    success(msg) {
      if (_plain) console.log(`${sym.ok()} ${msg}`);
      else clack.log.success(msg);
    },
    warn(msg) {
      if (_plain) console.warn(`${sym.warn()} ${msg}`);
      else clack.log.warn(msg);
    },
    error(msg) {
      if (_plain) console.error(`${sym.err()} ${msg}`);
      else clack.log.error(msg);
    },
  },
};

/** What a caller that asked for JSON gets when a command fails. `crunes run` gives the same object. */
export function writeError(message, { code = 'FAILED', hint } = {}) {
  if (_json) process.stdout.write(JSON.stringify({ type: 'error', code, message, ...(hint && { hint }) }) + '\n');
}

/** End a command that failed: every one says so in this way. Status 2 is for a wrong call. */
export function fail(message, { status = 1, code = status === 2 ? 'USAGE_ERROR' : 'FAILED', hint } = {}) {
  output.error(message);
  if (hint) console.error(`hint: ${hint}`);
  writeError(message, { code, hint });
  process.exit(status);
}
