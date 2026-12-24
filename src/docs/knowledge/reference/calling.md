---
type: reference
title: Calling runes
description: "Where flags go on the command line, and how the arguments reach a rune."
---
# Calling runes

Crunes enforces a strict 3-tier boundary when executing runes via the CLI. Misplacing flags will cause the parser to fail or misinterpret the arguments.

## The Strict 3-Tier Parsing Boundary

The rune key is the border. Global flags may stand anywhere before it, also after `run`; everything after it belongs to the rune:
1. **Global Flags**: Options parsed by the core process (e.g. `--cwd <path>`, `-p` for plain output, `--verbose`).
2. **Command Flags**: Options parsed by the `run` command (e.g. `-s summary`, `--format json`).
3. **Rune Arguments**: Config and positional values passed directly to the execution sandbox.

```bash
# Correct Flag Placement
crunes --cwd ./project -p run --format json greeting "Alice"
```

> [!WARNING]
> Global and command flags stand before the rune key. After it they belong to the rune: `crunes run demo --format json` hands `--format json` to `demo`.

> [!WARNING]
> `--help` is answered only for a rune with an argument schema. One without runs for real. `crunes docs rune <key>` shows how a rune is called without calling its `run`.

## Output for programs

Text output is for reading: it holds the content of the sections, without their names or any fixed marks. A program takes `--format json` for one document at the end, or `--format jsonl` for one event per line while the rune runs. Both have the names, attributes and data of the sections, and a failure as an object, see [errors](/recipes/errors.md#errors-for-programs).

## Section Filter

Section filters are passed before the rune key with `-s` / `--section`. Everything after the rune key belongs to the rune:

```bash
# CORRECT: -s precedes the rune key
crunes run -s endpoints api v2

# INCORRECT: -s after the key is passed as a raw rune arg, not a section filter
crunes run api v2 --section endpoints
```

## Custom Commands & Nested Parameters Mapping

Runes can recursively nest commands using `.command()` on the builder. Inside `run(args)`, Crunes automatically exposes:
- **`args.$command`**: The space-separated matched command path string (e.g. `"remote add"`).
- **`args.$commands`**: The matched command path levels array (e.g. `["remote", "add"]`).
- **`args._`**: Data positionals only — command tokens are stripped, so `args._[0]` is always the first user-supplied value after the matched command.
- **Named Positionals**: Parameters like `<name>` or `[scope]` are automatically mapped to `args.name` or `args.scope`.
- **Options** have one name, in camel case: `--dry-run` is `args.dryRun`. `--no-docker` is `args.docker`, true unless it is given.
- A word that is none of the commands stops the rune with status 2, unless a positional is declared beside them. Then it is taken as text, so a mistyped command is not noticed: `crunes docs rune <key>` shows which commands there are.

## Chaining Runes

Each `crunes run` invocation runs one rune. Chain multiple runes with your shell (`crunes run a && crunes run b`).
