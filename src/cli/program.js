import path from 'node:path'
import { Command, InvalidArgumentError, Option } from 'commander'
import { configure as configureOutput, output, writeError } from '../shared/output.js'
import { getHistoryPath } from '../store/index.js'
import { KEEP_DAYS } from '../history/index.js'

// Each loads on use only.
const PACKAGE_HANDLERS = {
  install:   () => import('../package/commands/install.js'),
  uninstall: () => import('../package/commands/uninstall.js'),
  list:      () => import('../package/commands/list.js'),
  update:    () => import('../package/commands/update.js'),
  trust:     () => import('../package/commands/trust.js'),
  enable:    () => import('../package/commands/enable.js'),
  disable:   () => import('../package/commands/disable.js'),
}

/** A group called without a command shows its help, which is an answer and not an error. */
class CrunesCommand extends Command {
  createCommand(name) { return new CrunesCommand(name) }
  help() { super.help() }
}

function positiveNumber(value) {
  if (!/^[1-9]\d*$/.test(value)) throw new InvalidArgumentError('It must be a whole number above 0.')
  return Number(value)
}

const plainMessage = text => text.replace(/^error: /, '').trimEnd()

export function buildProgram() {
  const program = new CrunesCommand()

  program
    .name('crunes')
    .description('CLI tool for managing context runes')
    .version('0.15.1', '-v, --version')
    .enablePositionalOptions()
    .showSuggestionAfterError(true)
    .configureOutput({ outputError: text => output.error(plainMessage(text)) })
    .exitOverride((err) => {
      if (err.code === 'commander.helpDisplayed' || err.code === 'commander.version') {
        process.exit(0)
      }
      if (
        err.code?.startsWith('commander.unknown') ||
        err.code?.startsWith('commander.missing') ||
        err.code === 'commander.excessArguments' ||
        err.code === 'commander.invalidArgument'
      ) {
        writeError(plainMessage(err.message), { code: 'USAGE_ERROR' })
        process.exit(2)
      }
      process.exit(err.exitCode ?? 1)
    })
    .option('-y, --yes', 'assume yes to all prompts and skip interactive mode (also auto-detected in non-TTY environments)')
    .option('-p, --plain', 'plain output: no colors, no box-drawing, plain symbols — optimised for AI/pipe use')
    .option('--cwd <path>', 'project root to use instead of the current working directory')
    .option('--ccd <path>', 'config directory — where .crunes/config.json and local rune files live (default: --cwd)')
    .option('--verbose', 'print full error stack traces and other verbose output')
    .action(async () => {
      const { homeHandler } = await import('./commands/home.js')
      await homeHandler({ projectRoot: projectRoot(), configRoot: configRoot() })
    })

  program.hook('preAction', (_thisCommand, actionCommand) => {
    const opts = { ...program.opts(), ...actionCommand.opts() }
    configureOutput({ plain: !!opts.plain, verbose: !!opts.verbose, json: opts.format === 'json' })
    if (opts.verbose) {
      console.error(`[crunes:debug] Executing command: ${actionCommand.name()}`)
    }
  })

  function projectRoot() {
    const cwd = program.opts().cwd
    return cwd ? path.resolve(process.cwd(), cwd) : process.cwd()
  }

  function configRoot() {
    const ccd = program.opts().ccd
    return ccd ? path.resolve(process.cwd(), ccd) : projectRoot()
  }

  program
    .command('run [args...]')
    .description('Run a rune and output the result.')
    .addHelpText('after',
      '\nGlobal flags (e.g. --cwd, -p) may appear anywhere before the rune key.\n\n' +
      'Syntax:\n' +
      '  [run-flags] <key> [rune-args...]\n\n' +
      'Command flags:\n' +
      '  --format text|json|jsonl  output format (default: text)\n' +
      '  -s, --section s1,s2       filter output sections (globs supported)\n' +
      '  --time                    say how long the run took, on standard error\n\n' +
      'Key prefixes:\n' +
      '  project:name              resolve from project config only\n' +
      '  plugin:name               resolve directly from an enabled plugin\n' +
      '  name                      auto-resolve: project config first, then plugins\n\n' +
      'For rune argument documentation: crunes docs rune <key>'
    )
    .allowUnknownOption()
    .passThroughOptions()
    .action(async (args, _opts, _command) => {
      const { handler, parseRunArgs } = await import('../rune/commands/run.js')
      const { key, sections, runeArgs, format, time } = parseRunArgs(args)
      await handler({ key, sections, runeArgs, format, time, projectRoot: projectRoot(), configRoot: configRoot() })
    })

  program
    .command('repl [args...]')
    .description('Run a rune in interactive REPL mode (keeps isolate alive across inputs).')
    .addHelpText('after',
      '\nGlobal flags (e.g. --cwd, -p) may appear anywhere before the rune key.\n\n' +
      'Syntax:\n' +
      '  [--format text|jsonl] [-s s1,s2] <key> [rune-args...]\n\n' +
      'Command flags:\n' +
      '  --format text|jsonl  output format (default: text)\n' +
      '  -s, --section s1,s2  filter output sections (globs supported)\n\n' +
      'The rune must export repl(args) and/or inputRepl(input).\n' +
      'For rune argument documentation: crunes docs rune <key>'
    )
    .allowUnknownOption()
    .passThroughOptions()
    .action(async (args, _opts, _command) => {
      const { handler, parseReplArgs } = await import('../rune/commands/repl.js')
      const { key, runeArgs, sections, format } = parseReplArgs(args)
      await handler({ key, runeArgs, sections, format, projectRoot: projectRoot(), configRoot: configRoot() })
    })

  const REFERENCES = `
A reference names a piece of the documentation, and its end says how much of it:
  utils/            what is in a folder
  utils/fs#         the outline of a page
  utils/fs          the whole page
  utils/fs#stat     one section; for functions fs.stat is enough
  'utils/fs#read*'  every section that matches
Mix them freely in one call. Each answer starts with its reference.`

  const docs = program.command('docs').description('Read what comes with crunes, its plugins and its libraries')
    .addHelpText('after', `${REFERENCES}

Start with:
  crunes docs list
  crunes docs search read a file line by line
  crunes docs read recipes/first-rune utils/fs# fs.stat`)
  const roots = () => ({ projectRoot: projectRoot(), configRoot: configRoot() })
  const jsonOption = () => new Option('--format <format>', 'output format').choices(['text', 'json']).default('text')

  docs
    .command('list [references...]')
    .alias('ls')
    .description('Show the index, or one level below what is named')
    .addOption(jsonOption())
    .action(async (references, opts) => {
      const { handler } = await import('../docs/commands/list.js')
      await handler({ references, format: opts.format, ...roots() })
    })

  docs
    .command('read <references...>')
    .description('Print pages, outlines and sections, several at once')
    .addOption(jsonOption())
    .addHelpText('after', REFERENCES)
    .action(async (references, opts) => {
      const { handler } = await import('../docs/commands/read.js')
      await handler({ references, format: opts.format, ...roots() })
    })

  docs
    .command('search <words...>')
    .description('Find functions and pages by what they do, best first')
    .option('-n, --limit <n>', 'how many to show', positiveNumber, 10)
    .addOption(jsonOption())
    .action(async (words, opts) => {
      const { handler } = await import('../docs/commands/search.js')
      await handler({ words, limit: opts.limit, format: opts.format, ...roots() })
    })

  docs
    .command('utils [references...]')
    .description('What runes import from @utils: fs, fs.stat, \'fs.read*\'')
    .addOption(jsonOption())
    .addHelpText('after', '\nText is what "docs read" prints. --format json gives the same as data: parameters, types, results and permissions.\nEverything at once: crunes docs utils \'*\' --format json')
    .action(async (references, opts) => {
      const { handler } = await import('../docs/commands/utils.js')
      await handler({ references, format: opts.format, ...roots() })
    })

  docs
    .command('library [references...]')
    .alias('lib')
    .description('What the installed libraries offer to runes: db, db.connect')
    .addOption(jsonOption())
    .action(async (references, opts) => {
      const { handler } = await import('../docs/commands/library.js')
      await handler({ references, format: opts.format, ...roots() })
    })

  docs
    .command('globals [references...]')
    .description('What runes have without importing it: web, fetch, URL')
    .addOption(jsonOption())
    .action(async (references, opts) => {
      const { handler } = await import('../docs/commands/globals.js')
      await handler({ references, format: opts.format, ...roots() })
    })

  docs
    .command('exports [references...]')
    .description('Rune lifecycle exports: args, run, repl, inputRepl')
    .addOption(jsonOption())
    .action(async (references, opts) => {
      const { handler } = await import('../docs/commands/exports.js')
      await handler({ references, format: opts.format, ...roots() })
    })

  docs
    .command('rune [references...]')
    .description('How a rune is called: knowledge-base, knowledge-base.read, \'knowledge-base.*\'; without one, every rune of this project')
    .addOption(jsonOption())
    .action(async (references, opts) => {
      const { handler } = await import('../docs/commands/rune.js')
      await handler({ references, format: opts.format, ...roots() })
    })

  program
    .command('version')
    .description('Print the installed version and check for updates')
    .option('--no-check', 'skip the npm update check')
    .action(async (opts) => {
      const { handler } = await import('./commands/version.js')
      await handler({ check: opts.check, plain: !!program.opts().plain })
    })

  program
    .command('doctor')
    .description('Verify environment and project setup')
    .addOption(new Option('--format <format>', 'output format').choices(['text', 'json']).default('text'))
    .option('-p, --plain', 'plain output: no colors, no box-drawing, plain symbols — optimised for AI/pipe use')
    .action(async (opts) => {
      const { handler } = await import('./commands/doctor.js')
      await handler({ format: opts.format, projectRoot: projectRoot() })
    })

  program
    .command('list')
    .alias('ls')
    .description('List all registered runes')
    .addOption(new Option('--format <format>', 'output format').choices(['text', 'json']).default('text'))
    .option('-p, --plain', 'plain output: no colors, no box-drawing, plain symbols — optimised for AI/pipe use')
    .option('-g, --global', 'list only runes of the global config (~/.crunes/config.json) and of the plugins it enables')
    .action(async (opts) => {
      const { handler } = await import('../rune/commands/list.js')
      await handler({ format: opts.format, plain: !!program.opts().plain || !!opts.plain, projectRoot: projectRoot(), configRoot: configRoot(), global: !!opts.global })
    })

  const history = program
    .command('history')
    .description('Look back at earlier runs')
    .addHelpText('after', () => `\nEntries stay on this computer for about ${KEEP_DAYS} days, in ${getHistoryPath()}\n` +
      'They name the commands and options a rune declares, never their values, file names or output.\nTurn it off with: crunes config set --layer global settings.history false')

  history
    .command('list')
    .alias('ls')
    .description('Show the latest runs: when, how long and how they ended')
    .argument('[rune]', 'only runs of this rune')
    .option('-a, --all', 'runs of every folder, not only this one')
    .option('--failed', 'only runs that failed or never finished')
    .option('--slow', 'the slowest first')
    .option('-n, --limit <n>', 'how many to show', positiveNumber, 20)
    .addOption(new Option('--format <format>', 'output format').choices(['text', 'json']).default('text'))
    .action(async (rune, opts) => {
      const { handler } = await import('../history/commands/list.js')
      await handler({ rune, projectRoot: projectRoot(), ...opts })
    })

  history
    .command('show <id>')
    .description('Show one run and what it waited for: programs, web requests and runes')
    .addOption(new Option('--format <format>', 'output format').choices(['text', 'json']).default('text'))
    .action(async (id, opts) => {
      const { handler } = await import('../history/commands/show.js')
      await handler({ id, format: opts.format })
    })

  history
    .command('clear')
    .description('Remove all entries')
    .action(async () => {
      const { handler } = await import('../history/commands/clear.js')
      await handler()
    })

  // Job management commands
  const jobs = program.command('job').description('Manage background jobs')

  jobs
    .command('list')
    .alias('ls')
    .description('List the running background jobs of this folder')
    .option('-a, --all', 'jobs of every folder, not only this one')
    .addOption(new Option('--format <format>', 'output format').choices(['text', 'json']).default('text'))
    .action(async (opts) => {
      const { handler } = await import('../job/commands/list.js')
      await handler({ format: opts.format, projectDir: projectRoot(), all: !!opts.all })
    })

  jobs
    .command('clear')
    .description('Remove finished jobs of this folder and their output')
    .option('-a, --all', 'jobs of every folder, not only this one')
    .addHelpText('after', '\nRunning jobs are kept. Finished ones also go away by themselves after about 7 days.')
    .action(async (opts) => {
      const { handler } = await import('../job/commands/clear.js')
      await handler({ projectDir: projectRoot(), all: !!opts.all })
    })

  jobs
    .command('kill <id>')
    .description('Send SIGTERM to a background job and remove its record')
    .action(async (id) => {
      const { handler } = await import('../job/commands/kill.js')
      await handler({ id, projectDir: projectRoot() })
    })

  // Shell diagnostics
  const shell = program.command('shell').description('Inspect how commands are parsed and permission-checked')

  shell
    .command('explain <cmd>')
    .description('Show the command positions and redirect targets a command resolves to')
    .option('-s, --shell <mode>', "force a shell mode: 'bash' or 'cmd'")
    .addOption(new Option('--format <format>', 'output format').choices(['text', 'json']).default('text'))
    .action(async (cmd, opts) => {
      const { handler } = await import('../rune/commands/shell-explain.js')
      await handler({ cmd, shellMode: opts.shell, format: opts.format })
    })

  // Cache management commands
  const cache = program.command('cache').description('Manage cache buckets')

  cache
    .command('list')
    .alias('ls')
    .description('List cache buckets of this project, and those plugins keep for every project')
    .option('--plugin [pluginId]', 'filter to plugin-related buckets; pass a value to match a specific plugin')
    .addOption(new Option('--format <format>', 'output format').choices(['text', 'json']).default('text'))
    .action(async (opts) => {
      const { handler } = await import('../cache/commands/list.js')
      await handler({ projectDir: projectRoot(), plugin: opts.plugin, format: opts.format })
    })

  cache
    .command('clear [id]')
    .description('Remove expired keys from one cache bucket, or from all that "cache list" shows')
    .option('--plugin [pluginId]', 'filter to plugin-related buckets')
    .action(async (id, opts) => {
      const { handler } = await import('../cache/commands/clear.js')
      await handler({ id, projectDir: projectRoot(), plugin: opts.plugin })
    })

  cache
    .command('delete <id>')
    .alias('rm')
    .description('Delete a cache bucket directory')
    .option('--plugin [pluginId]', 'filter to plugin-related buckets')
    .action(async (id, opts) => {
      const { handler } = await import('../cache/commands/delete.js')
      await handler({ id, projectDir: projectRoot(), yes: !!program.opts().yes, plugin: opts.plugin })
    })

  cache
    .command('unset <id> <key>')
    .description('Remove a single key from a cache bucket')
    .option('--plugin [pluginId]', 'filter to plugin-related buckets')
    .action(async (id, key, opts) => {
      const { handler } = await import('../cache/commands/unset.js')
      await handler({ id, key, projectDir: projectRoot(), plugin: opts.plugin })
    })

  // SQLite management commands
  const sqlite = program.command('sqlite').description('Manage SQLite databases')

  sqlite
    .command('list')
    .alias('ls')
    .description('List SQLite databases of this project, and those plugins keep for every project')
    .option('--plugin [pluginId]', 'filter to plugin-related databases; pass a value to match a specific plugin')
    .addOption(new Option('--format <format>', 'output format').choices(['text', 'json']).default('text'))
    .action(async (opts) => {
      const { handler } = await import('../sqlite/commands/list.js')
      await handler({ projectDir: projectRoot(), plugin: opts.plugin, format: opts.format })
    })

  sqlite
    .command('delete <id>')
    .alias('rm')
    .description('Delete a SQLite database file')
    .option('--plugin [pluginId]', 'filter to plugin-related databases')
    .action(async (id, opts) => {
      const { handler } = await import('../sqlite/commands/delete.js')
      await handler({ id, yes: !!program.opts().yes, projectDir: projectRoot(), plugin: opts.plugin })
    })

  sqlite
    .command('query <id> <sql>')
    .description('Run a SQL query against a SQLite database (readonly)')
    .option('--plugin [pluginId]', 'filter to plugin-related databases')
    .action(async (id, sql, opts) => {
      const { handler } = await import('../sqlite/commands/query.js')
      await handler({ id, sql, projectDir: projectRoot(), plugin: opts.plugin })
    })

  const configCmd = program.command('config').description('Read and update crunes configuration')

  const layerOption = (desc, def) => {
    const opt = new Option('--layer <layer>', desc).choices(['global', 'project', 'local'])
    return def ? opt.default(def) : opt
  }

  configCmd
    .command('get <path>')
    .description('Read a config value by dotted path')
    .addOption(layerOption('config layer: global, project, or local'))
    .option('--show-origin', 'show the layer and file each value came from')
    .addOption(new Option('--format <format>', 'output format').choices(['text', 'json']).default('text'))
    .action(async (dotPath, opts) => {
      const { getHandler } = await import('../core/commands/config.js')
      await getHandler({ path: dotPath, layer: opts.layer, showOrigin: !!opts.showOrigin, format: opts.format, configRoot: configRoot() })
    })

  configCmd
    .command('set <path> <value>')
    .description('Set a config value (JSON or string) at a dotted path')
    .addOption(layerOption('config layer: global, project, or local', 'project'))
    .action(async (dotPath, value, opts) => {
      const { setHandler } = await import('../core/commands/config.js')
      await setHandler({ path: dotPath, value, layer: opts.layer, configRoot: configRoot() })
    })

  configCmd
    .command('unset <path>')
    .description('Remove a config key by dotted path')
    .addOption(layerOption('config layer: global, project, or local', 'project'))
    .action(async (dotPath, opts) => {
      const { unsetHandler } = await import('../core/commands/config.js')
      await unsetHandler({ path: dotPath, layer: opts.layer, configRoot: configRoot() })
    })

  configCmd
    .command('list')
    .alias('ls')
    .description('List config entries')
    .addOption(layerOption('config layer: global, project, or local'))
    .option('--show-origin', 'show layer file paths')
    .addOption(new Option('--format <format>', 'output format').choices(['text', 'json']).default('text'))
    .action(async (opts) => {
      const { listHandler } = await import('../core/commands/config.js')
      await listHandler({ layer: opts.layer, showOrigin: !!opts.showOrigin, format: opts.format, configRoot: configRoot() })
    })

  const permissionsCmd = program.command('permissions').alias('perms').description('Show and update rune permissions')

  permissionsCmd
    .command('show [rune]')
    .description('Show effective permissions for one or all runes')
    .option('--repl', 'inspect the repl block instead of run')
    .addOption(layerOption('inspect one config layer: global, project, or local'))
    .addOption(new Option('--format <format>', 'output format').choices(['text', 'json']).default('text'))
    .action(async (rune, opts) => {
      const { showPermissionsHandler } = await import('../core/commands/permissions.js')
      await showPermissionsHandler({ rune, repl: !!opts.repl, layer: opts.layer, format: opts.format, configRoot: configRoot() })
    })

  permissionsCmd
    .command('allow <rune> <grants...>')
    .description('Add (or --remove) permission grants for a rune')
    .option('--remove', 'remove matching grants from this layer instead of adding them')
    .option('--repl', 'target the repl block instead of run')
    .addOption(layerOption('config layer: global, project, or local', 'project'))
    .action(async (rune, grants, opts) => {
      const { modifyPermissionsHandler } = await import('../core/commands/permissions.js')
      await modifyPermissionsHandler({ rune, grants, kind: 'allow', remove: !!opts.remove, repl: !!opts.repl, layer: opts.layer, configRoot: configRoot() })
    })

  permissionsCmd
    .command('deny <rune> <grants...>')
    .description('Add (or --remove) permission deny rules for a rune')
    .option('--remove', 'remove matching deny rules from this layer instead of adding them')
    .option('--repl', 'target the repl block instead of run')
    .addOption(layerOption('config layer: global, project, or local', 'project'))
    .action(async (rune, grants, opts) => {
      const { modifyPermissionsHandler } = await import('../core/commands/permissions.js')
      await modifyPermissionsHandler({ rune, grants, kind: 'deny', remove: !!opts.remove, repl: !!opts.repl, layer: opts.layer, configRoot: configRoot() })
    })

  program
    .command('init')
    .description('Create .crunes/config.json in the current project')
    .option('-g, --global', 'operate on the global config (~/.crunes/config.json) instead of the project')
    .action(async (opts) => {
      const { handler } = await import('../core/commands/init.js')
      await handler({ yes: !!program.opts().yes, projectRoot: projectRoot(), configRoot: configRoot(), global: !!opts.global })
    })

  program
    .command('types')
    .description('Sync editor .d.ts types (.crunes/types/) for @utils, lifecycle, and installed @lib/* libraries')
    .action(async () => {
      const { handler } = await import('../core/commands/types.js')
      await handler({ projectRoot: projectRoot(), configRoot: configRoot() })
    })

  program
    .command('create [new-rune]')
    .alias('new')
    .description('Scaffold a new rune and register it in config')
    .addOption(new Option('--format <format>', 'rune output format').choices(['tree', 'markdown']))
    .option('--path <path>', 'file path for the rune (default: .crunes/runes/<key>/src/index.rune.js)')
    .addOption(new Option('--lang <lang>', 'scaffold a script rune instead of a sandboxed JS one').choices(['python', 'bash', 'node']))
    .option('--name <name>', 'human-readable label shown in crunes list')
    .option('--description <description>', 'short description of what context this rune provides')
    .option('-g, --global', 'operate on the global config (~/.crunes/config.json) instead of the project')
    .option('--plugin', 'register the rune in .crunes-package/manifest.json instead of .crunes/config.json')
    .option('--project', 'register the rune in .crunes/config.json even when .crunes-package/manifest.json exists')
    .action(async (key, opts) => {
      const { handler } = await import('../rune/commands/create.js')
      await handler({ key, format: opts.format, lang: opts.lang, path: opts.path, name: opts.name, description: opts.description, yes: !!program.opts().yes, projectRoot: projectRoot(), configRoot: configRoot(), global: !!opts.global, plugin: !!opts.plugin, project: !!opts.project })
    })

  program
    .command('add <key> <command> [argv...]')
    .description('Register an existing script or program as a rune (fixed arguments go after --)')
    .option('--name <name>', 'human-readable label shown in crunes list')
    .option('--description <description>', 'short description of what the rune does')
    .option('-g, --global', 'operate on the global config (~/.crunes/config.json) instead of the project')
    .addHelpText('after', '\nExamples:\n  crunes add coverage tools/coverage.py --description "Test coverage per module"\n  crunes add log git -- log --oneline -n 20')
    .action(async (key, command, argv, opts) => {
      const { handler } = await import('../rune/commands/add.js')
      await handler({ key, command, argv, name: opts.name, description: opts.description, configRoot: configRoot(), global: !!opts.global })
    })

  // Packages: plugins and libraries are managed by the same commands
  const packageCommands = (kind, description) => {
    const command = program.command(kind).description(description)
    const load = async (name, options) => {
      const { handler } = await PACKAGE_HANDLERS[name]()
      await handler({ kind, projectRoot: projectRoot(), configRoot: configRoot(), yes: !!program.opts().yes, ...options })
    }
    const all = kind === 'library' ? 'libraries' : 'plugins'
    command.command('install <sources...>')
      .alias('i')
      .description(`Install one or more ${all} from a configured marketplace in the format <marketplace>@<name>`)
      .option('-g, --global', 'enable in the global config (~/.crunes/config.json) instead of the project')
      .action((sources, opts) => load('install', { sources, global: !!opts.global }))
    command.command(`uninstall <${all}...>`)
      .alias('rm')
      .description(`Uninstall one or more installed ${all}`)
      .option('-g, --global', `also drop from the global config (~/.crunes/config.json)`)
      .action((names, opts) => load('uninstall', { names, global: !!opts.global }))
    command.command('list')
      .alias('ls')
      .description(`List installed ${all}`)
      .addOption(new Option('--format <format>', 'output format').choices(['text', 'json']).default('text'))
      .option('-p, --plain', 'plain output: no colors, no box-drawing, plain symbols — optimised for AI/pipe use')
      .action(opts => load('list', { format: opts.format }))
    command.command(`update [${all}...]`)
      .description(`Update one, several, or all installed ${all}`)
      .action(names => load('update', { names }))
    command.command(`trust <${kind}>`)
      .description(`Review the code of a ${kind} that runs outside the sandbox, and trust it to run`)
      .action(name => load('trust', { name }))
    command.command(`enable <${all}...>`)
      .description(`Turn one or more ${all} on in this project`)
      .option('-g, --global', 'enable in the global config (~/.crunes/config.json), for every directory')
      .action((names, opts) => load('enable', { names, global: !!opts.global }))
    command.command(`disable <${all}...>`)
      .description(`Turn one or more ${all} off for this project, including ones enabled globally`)
      .option('-g, --global', 'disable in the global config (~/.crunes/config.json) instead of the project')
      .action((names, opts) => load('disable', { names, global: !!opts.global }))
    return command
  }
  const plugin = packageCommands('plugin', 'Manage plugins: packages that give you runes')
  packageCommands('library', 'Manage libraries: packages that runes import as @lib/<name>').alias('lib')

  plugin
    .command('create [new-plugin]')
    .alias('new')
    .description('Scaffold a new plugin directory with all required files')
    .option('--description <text>', 'short description for .crunes-package/manifest.json and marketplace.json')
    .option('--author <name>', 'author name (default: git config user.name)')
    .option('--license <spdx>', 'SPDX license identifier (default: MIT)')
    .option('--out <path>', 'output directory (default: ./<name>)')
    .option('--multi', 'scaffold under runes/example/{src,test}/ for a multi-rune plugin')
    .action(async (name, opts) => {
      const { handler } = await import('../package/commands/create.js')
      await handler({ name, description: opts.description, author: opts.author, license: opts.license, out: opts.out, multi: !!opts.multi, yes: !!program.opts().yes, projectRoot: projectRoot() })
    })

  // Template commands
  const template = program.command('template').description('Manage rune templates')

  template
    .command('list [template-source]')
    .alias('ls')
    .description('List available templates. [template-source] can be "project" (project config only) or a plugin name; omit to list all.')
    .addOption(new Option('--format <format>', 'output format').choices(['text', 'json']).default('text'))
    .action(async (source, opts) => {
      const { handler } = await import('../template/commands/list.js')
      await handler({ source, format: opts.format, plain: !!program.opts().plain, projectRoot: projectRoot(), configRoot: configRoot() })
    })

  template
    .command('apply <template>')
    .description('Copy a template folder into the project as a new rune and register it in config.')
    .addHelpText('after',
      '\nKey prefixes:\n' +
      '  project:name  — use a template defined in this project\'s config\n' +
      '  plugin:name   — use a template from a specific installed plugin\n' +
      '  name          — auto-resolve: project config first, then installed plugins'
    )
    .option('--as <new-rune>', 'register the rune under a different key (default: template name)')
    .option('--path <path>', 'folder for the rune (default: .crunes/runes/<key>)')
    .option('--name <name>', 'human-readable label shown in crunes list')
    .option('--description <description>', 'short description of what context this rune provides')
    .action(async (ref, opts) => {
      const { handler } = await import('../template/commands/apply.js')
      await handler({ ref, key: opts.as, path: opts.path, name: opts.name, description: opts.description, yes: !!program.opts().yes, projectRoot: projectRoot(), configRoot: configRoot() })
    })

  template
    .command('create [new-template]')
    .alias('new')
    .description('Scaffold a new template folder and register it in config')
    .option('--path <path>', 'folder for the template (default: .crunes/templates/<name>)')
    .addOption(new Option('--lang <lang>', 'scaffold a script template instead of a sandboxed JS one').choices(['python', 'bash', 'node']))
    .option('--name <name>', 'display label shown in crunes template list (separate from the template key)')
    .option('--description <description>', 'short description of what kind of rune this template produces')
    .option('-g, --global', 'operate on the global config (~/.crunes/config.json) instead of the project')
    .action(async (name, opts) => {
      const { handler } = await import('../template/commands/create.js')
      await handler({ name, path: opts.path, lang: opts.lang, templateName: opts.name, description: opts.description, yes: !!program.opts().yes, projectRoot: projectRoot(), configRoot: configRoot(), global: !!opts.global })
    })

  // Marketplace commands
  const marketplace = program.command('marketplace').description('Manage plugin marketplace sources')

  marketplace
    .command('add <url>')
    .description('Add a marketplace source URL')
    .action(async (url) => {
      const { handler } = await import('../marketplace/commands/add.js')
      await handler({ url })
    })

  marketplace
    .command('remove <url>')
    .alias('rm')
    .description('Remove a marketplace, given its name or source URL')
    .action(async (url) => {
      const { handler } = await import('../marketplace/commands/remove.js')
      await handler({ url })
    })

  marketplace
    .command('list')
    .alias('ls')
    .description('List configured marketplace sources')
    .addOption(new Option('--format <format>', 'output format').choices(['text', 'json']).default('text'))
    .option('-p, --plain', 'plain output: no colors, no box-drawing, plain symbols — optimised for AI/pipe use')
    .action(async (opts) => {
      const { handler } = await import('../marketplace/commands/list.js')
      await handler({ format: opts.format })
    })

  marketplace
    .command('search <query>')
    .description('Search for plugins across configured marketplace sources')
    .addOption(new Option('--format <format>', 'output format').choices(['text', 'json']).default('text'))
    .action(async (query, opts) => {
      const { handler } = await import('../marketplace/commands/search.js')
      await handler({ query, format: opts.format })
    })

  marketplace
    .command('update [url]')
    .description('Refresh cached marketplace data, given a name or source URL (all marketplaces if none given)')
    .action(async (url) => {
      const { handler } = await import('../marketplace/commands/update.js')
      await handler({ url })
    })

  marketplace
    .command('browse')
    .description('List all plugins from all configured marketplace sources')
    .addOption(new Option('--format <format>', 'output format').choices(['text', 'json']).default('text'))
    .action(async (opts) => {
      const { handler } = await import('../marketplace/commands/browse.js')
      await handler({ format: opts.format })
    })

  // Completions
  const completions = program.command('completions').description('Manage shell tab-completions')

  completions
    .command('bash [args...]')
    .description('Bash completion handler — called by the installed hook at tab-press time.')
    .allowUnknownOption()
    .passThroughOptions()
    .helpOption(false)
    .action(async () => {
      const { bashHandler } = await import('./commands/completions.js')
      await bashHandler(program)
    })

  completions
    .command('zsh [words...]')
    .description('Zsh completion handler — called by the installed hook at tab-press time.')
    .allowUnknownOption()
    .passThroughOptions()
    .helpOption(false)
    .action(async (words) => {
      const { wordsHandler } = await import('./commands/completions.js')
      await wordsHandler(words, program)
    })

  completions
    .command('fish [words...]')
    .description('Fish completion handler — called by the installed hook at tab-press time.')
    .allowUnknownOption()
    .passThroughOptions()
    .helpOption(false)
    .action(async (words) => {
      const { wordsHandler } = await import('./commands/completions.js')
      await wordsHandler(words, program)
    })

  completions
    .command('powershell [elements...]')
    .description('PowerShell completion handler — called by the installed hook at tab-press time.')
    .allowUnknownOption()
    .action(async (elements) => {
      const { powershellHandler } = await import('./commands/completions.js')
      await powershellHandler(elements, program)
    })

  completions
    .command('install <shell>')
    .description(
      'Append the completion hook for <shell> to your shell profile (idempotent).\n' +
      '  Supported: bash, zsh, fish, powershell\n' +
      '  Examples:\n' +
      '    crunes completions install bash        # appends to ~/.bashrc\n' +
      '    crunes completions install zsh         # appends to ~/.zshrc\n' +
      '    crunes completions install fish        # appends to ~/.config/fish/config.fish\n' +
      '    crunes completions install powershell  # appends to PowerShell $PROFILE'
    )
    .action(async (shell) => {
      const { installHandler } = await import('./commands/completions.js')
      await installHandler(shell)
    })

  return program
}
