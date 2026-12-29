---
type: recipe
title: A rune is blocked by a permission
description: "Read the refusal, decide whether the rune should have that power, and allow just that in the right place."
knowledge_base_template: mustache
---
# A rune is blocked by a permission

{{{#denied.length}}}
## Latest refusals

The latest runs in this folder that a missing permission stopped:

{{{#denied}}}
- {{{when}}}, `{{{rune}}}`: {{{result}}}
{{{/denied}}}

{{{/denied.length}}}
## Read the refusal

It names exactly what was missing, such as `'fs.read:notes.txt' is not permitted.`, and below it the command that would allow it. With `--format json` that command is the `hint` of the error. The run ends with status 77.

## Decide

The commands are ready to run, but the question is yours: should this rune be able to do that? Allow what was refused, or the folder the rune is for. A wide rule such as `fs.read:**` or `*` makes the refusal go away and with it the protection.

```bash
crunes permissions allow <rune> 'fs.read:docs/**'
crunes permissions deny <rune> 'fs.write:.env*'
crunes permissions show <rune>
```

A `deny` wins over any `allow`. What a function needs is in its page: `crunes docs read fs.glob`.

## Commands in a shell

Each program in a pipeline needs a `shell.run` of its own, and a file it is redirected to needs `fs.write`. This shows how crunes takes a line apart:

```bash
crunes shell explain "git log --oneline | head -3 > out.txt"
```

## File patterns

`fs.glob`, `fs.read` and `fs.write` are different permissions. The pattern of `fs.glob` must be allowed letter by letter, or with `fs.glob:*`; a wider pattern does not cover a narrower one.

## Where the permission goes

{{{#layers}}}
- {{{name}}}: `{{{file}}}`{{{^exists}}} (not there yet){{{/exists}}}
{{{/layers}}}

`crunes permissions allow` writes to the project, `--layer local` to the file only you have, `--layer global` to the one for every folder. Pass `--remove` to delete a grant from that layer. **A global permission counts in every folder** the rune is started in, so keep `fs.write` and `shell.run` out of it.

- `run` and `repl` have separate permissions. `--repl` allows it for the REPL.
- For a rune of a plugin use its full name, `marketplace@plugin:rune`. The command in the refusal has it already.
- A script rune has no permissions: it runs with your full access.
- To prevent AI agents from granting permissions through the CLI, set `"settings": { "lockPermissions": true }` in `~/.crunes/config.json` or export `CRUNES_LOCK_PERMISSIONS=1`.

The grammar of all this is in [permissions](/reference/permissions.md).
