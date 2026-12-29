---
type: recipe
title: Write a plugin
description: "From the scaffold to a plugin others can install: manifest, permissions, docs that ship with it, and a try from a local marketplace."
---
# Write a plugin

Is a plugin the right thing? See [where it belongs](/recipes/choose.md#where-it-belongs).

## 1. Create it

```bash
crunes -y plugin create demo --description "Shows how a plugin works"
```

`--multi` makes room for several runes. The manifest is `.crunes-package/manifest.json`: each rune has to be named there, nothing is found by its file name. If you publish on npm, include `".crunes-package/"` in `package.json`'s `"files"` so `npm pack` carries it.

## 2. Ask for little

Users see the permissions and accept them when they install, and again when an update asks for more. `fs.write:./**` makes careful people say no. The rune can always read the plugin's own folder as `@plugin/`; the project, commands and the web need permissions.

A placeholder keeps them narrow and still adjustable: with `"fs.read:${vars:roots}/**"` the user sets `roots`, and the permission follows.

Script runes stay blocked until each user has read and trusted them with `crunes plugin trust`, and any change to them ends that. Say in the README why a sandboxed rune was not enough.

## 3. Ship knowledge

A folder `docs/` with an `index.md` comes with the plugin, and `crunes docs` shows it while the plugin is turned on. Help says what there is; use pages for what goes beyond it: recipes, traps, a specification.

`demo/docs/index.md`:

```md
---
knowledge_base_version: "0.1"
knowledge_base: demo
---
# Demo

How to get the most out of the demo.
```

`demo/docs/recipes/start.md`:

```md
---
type: recipe
title: Start with the demo
description: What to do first.
knowledge_base_template: mustache
---
# Start with the demo

Run `crunes run {{{rune.example.key}}}`.
```

See [knowledge pages](/reference/knowledge-pages.md) for what a page can use.

## 4. Try it

```bash
crunes -y marketplace add ./demo
crunes -y plugin install demo@demo
crunes run demo:example
crunes docs rune demo:example
crunes docs read demo/recipes/start
```

After a change: `crunes marketplace update demo` and `crunes plugin update demo`.

## Templates

A folder in `templates/`, named under `templates` in the manifest, is something users copy and change: `crunes template apply <template> --as <key>`. One with a script is shown to them first and needs their yes.
