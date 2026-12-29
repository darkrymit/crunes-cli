---
type: recipe
title: Change the config
description: "Set, look up and undo a setting from the command line, in the layer it belongs to."
knowledge_base_template: mustache
---
# Change the config

These files count here, later ones over earlier ones:

{{{#layers}}}
- {{{name}}}: `{{{file}}}`{{{^exists}}} (not there yet){{{/exists}}}
{{{/layers}}}

## Set, look up, undo

```bash
crunes config set name '"My project"'
crunes config get name --show-origin
crunes config unset name
crunes config list
```

A value is JSON when it can be read as JSON, and text otherwise. `--layer local` writes to the file only you have, `--layer global` to the one for every folder. A change that would make the config unreadable is refused.

## Settings of a rune

```bash
crunes config set runes.lines.vars.limit 20
```

The rune reads it with `vars.read('limit', 10)`. A rune of a plugin is written with its full name: `runes.crunes@knowledge-base:knowledge-base.vars.roots`.

## Add to a list

A plain list replaces the one it inherits, also the permissions a plugin comes with. A name with `+` adds to it and one with `-` takes away:

```json
{ "permissions": { "allow+": ["fs.read:docs/**"], "deny+": ["fs.write:.env*"] } }
```

`allow-` is not a `deny`: a wider rule that is still in the list may allow the same. `crunes permissions allow` and `deny` do the right one of these for you.

## Check it

```bash
crunes doctor
```

All fields are described in [config files](/reference/config.md).
