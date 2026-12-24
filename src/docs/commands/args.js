export async function handler() {
  process.stdout.write(`# Docs: The args(builder) Export

Runes declare options, positionals, examples, and nested commands using \`export function args(builder)\`. This is executed inside a sandboxed V8 isolate context before running the rune or loading help text.

## 1. Builder Methods Reference

- **\`.option(flags, description, defaultValue?)\`**: Declares a named flag.
  - *Example*: \`b.option('-v, --verbose', 'Verbose output', false)\`
  - It has one name in \`args\`, the long one in camel case: \`-n, --dry-run\` is \`args.dryRun\`.
  - \`--no-docker\` is \`args.docker\`: true, unless \`--no-docker\` is given. It needs no default.
- **\`.positional(spec, description)\`**: Declares a descriptive positional parameter.
  - *Example*: \`b.positional('<target>', 'Target path')\`
  - *Variadic (Rest) Example*: \`b.positional('<targets...>', 'One or more target paths')\` (collects all remaining positional arguments into \`args.targets\` as an array)
- **\`.example(usage, description)\`**: Adds a CLI calling example.
  - *Example*: \`b.example('crunes run my-rune hello', 'Basic call')\`
- **\`.command(name, description, callback?)\`**: Declares a recursively nested command.
  - The callback receives the subcommand's own builder instance, allowing nested subcommand chains.

- **\`.allowUnknownOptions()\`**: Lets \`run(args)\` receive options you did not declare, for example to pass them on to another program.

A rune that exports \`args\` is stopped with exit status 2 before \`run\` when it is given an option it does not declare, so a typo such as \`--limt 3\` is never ignored. \`--help\` prints the rune's help even when it is not declared.

A word where only a command can stand stops it the same way, with the commands there are. Text that is no command needs a positional, such as \`b.positional('[query...]', 'SQL')\`.

\`args\` is asked each time, for a run, for \`crunes docs rune\` and when Tab is pressed, so it may decide by \`vars\`, \`env\` or files which commands and options there are. Tab waits two seconds for it at most.

To also check for a missing command and required positionals, start \`run\` with:

\`\`\`javascript
const stop = rune.guard(args) // import { rune } from '@utils'
if (stop) return stop
\`\`\`

## 2. Declaring Nested Subcommands (Unified Example)

To build a clean command hierarchy with nested arguments/options, define subcommand callbacks recursively:

\`\`\`javascript
export function args(b) {
  return b
    // Root level options
    .option('--verbose', 'Verbose logs', false)
    
    // Command: remote
    .command('remote', 'Manage remote repositories', remote => {
      remote
        // Subcommand: remote add <name> <url> [--fetch]
        .command('add', 'Add a remote repository', add => {
          add
            .positional('<name>', 'Remote name')
            .positional('<url>', 'Remote URL')
            .option('--fetch', 'Fetch immediately', true)
        })
        // Subcommand: remote remove <name>
        .command('remove', 'Remove a remote repository', remove => {
          remove
            .positional('<name>', 'Remote name')
        })
    })
}
\`\`\`

## 3. Sandbox Extraction & Implicit Build Gotcha
The arguments builder runs inside a strict, secure V8 isolate. Because functions (methods) cannot cross the sandbox-host boundary directly, the host automatically calls \`.build()\` inside the sandbox. 

Developers can return the builder chain directly without appending \`.build()\`:
\`\`\`javascript
export function args(b) {
  return b.positional('<query>', 'Query search') // Implicitly built!
}
\`\`\`
\n`)
}
