---
type: reference
title: Runes of plugins
description: "How a rune of a plugin is named, told apart and given a name of your own."
---
# Runes of plugins

If two enabled plugins from different marketplaces happen to share a bare name, `crunes run <name>:<rune>` (and `repl`, and `docs rune`) needs the fully-qualified `marketplace@plugin:rune` form to pick one — e.g. `crunes run my-org@git:status` instead of the ambiguous `crunes run git:status`. An ambiguity error always lists the full keys to use.

A rune entry can also give a specific plugin rune its own project-local name and `vars`/`permissions` preset, by aliasing to it directly — useful any time you want a memorable name for one particular configuration of a plugin rune (e.g. a `deploy-staging` and `deploy-prod` entry both aliasing the same underlying rune with different `vars`). Disambiguating a same-named collision permanently is one example use of this:
```json
{
  "runes": {
    "git": { "plugin": "my-org@git:status" }
  }
}
```
Now `crunes run git` always resolves to that specific plugin rune, with no ambiguity, regardless of what else is enabled.
