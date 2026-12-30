---
type: reference
title: Knowledge pages
description: "The docs/ folder of a plugin or library: its format, its references, and what a page can fill in when it is read."
---
# Knowledge pages

Plugins and libraries can bring pages of their own, in a folder `docs/`. `crunes docs` shows them while the package is turned on: those of a plugin as `<plugin>/…`, those of a library as `@lib/<library>/…`.

## Format

It is the format of the `knowledge-base` plugin, Markdown files with a few lines of YAML before them:

- `docs/index.md` makes the folder a knowledge base, with `knowledge_base: <name>`, the name that `knowledge-base:` links to it use. References begin with the name of the plugin. The text under its heading says what is in it.
- Every other file is a page: `type`, `title` and a `description` of one sentence. `tags` are words a search should also find it by.
- An `index.md` in a folder describes that folder.
- `##` starts a section, which a reader can open alone. A short heading makes a short reference: `demo/recipes/start#setup`.
- `<!-- also: words -->` on a line under a heading holds words to find that section by. Readers do not see it.
- Links to other pages are `/recipes/start.md` within the same knowledge base and `knowledge-base:other/recipes/start` to another one. Readers see them as references.

`crunes run knowledge-base page broken` and `crunes run knowledge-base page dead` find links to nowhere and pages nobody links to.

## Pages that follow the project

With `knowledge_base_template: mustache` a page is filled in each time it is read, by [Mustache](https://mustache.github.io/mustache.5.html). A name with two braces is replaced by its value, `#` repeats a part for each entry or leaves it out when there is nothing, and `^` is the opposite.

| Name | What it is |
|---|---|
| `rune.<name>` | A rune of this plugin as it is in this project: `key`, `description`, `allow`, and `vars`, `commands`, `options` by name |
| `rune.<name>.commands.<command>` | `usage`, what follows `crunes run`, `description`, `options`, and its own `commands`. Not there when the project turned it off |
| `version` | The version of crunes |
| `project` | `config`, its file; nothing in a folder without a project |
| `layers` | The config files, each with `name`, `file`, `exists` |
| `granted.<kind>` | Runes of the config with a permission of that kind, each with `key` and `allow`, what the config allows it beyond its plugin |
| `failed` | The latest runs here that failed: `when`, `rune`, `result`, `id` |
| `denied` | The same, only those a missing permission stopped |
| `packages` | The plugins and libraries turned on here: `kind`, `name`, `version`, `description` |
| `configProblem` | Why the config cannot be read, or nothing |

A part for a command the project may turn off:

```md
{{{#rune.demo.commands.deploy}}}
## deploy

Run `crunes run {{{usage}}}`.
{{{/rune.demo.commands.deploy}}}
```

A page that is all about such a command begins with that part, before its heading. When nothing is left of it, the page is not there: neither in the index nor in a search.

A name nobody knows is an error, never an empty place. Only commands, options, vars and kinds of permissions may be missing, and only behind `#` or `^`.

The arguments of a rune are asked for when a page names it, which starts its sandbox. Do that where the page depends on it.
