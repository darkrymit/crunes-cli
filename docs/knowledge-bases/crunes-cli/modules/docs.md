---
type: module
title: docs
description: The knowledge that ships with crunes and its packages — pages made from written text and TypeScript declarations at build time, filled in with what is true in the project when they are read, and rune help from live schemas.
tags: [module, documentation, typedoc, knowledge-base, mustache]
resource: src/docs/
---

# docs

Everything `crunes docs` shows, for people and for programs. It is one knowledge base put together from several: crunes' own, and those of the plugins and libraries turned on in the project. Why it is one, and what the project's own knowledge base is for, is [a decision of the whole project](knowledge-base:crunes/decisions/knowledge-ships-with-the-tool.md).

**Submodules:** `build-knowledge.js` with `ts-walker.js`, `ts-formatter.js` and `api-pages.js` (step one), `template.js` and `values.js` (step two), `catalog.js`, `references.js`, `search.js` and `show.js` (reading), `library-types.js`, `help-render.js` (help of runes), `knowledge/` (the written pages), `commands/`.

## Two steps

**At build time** `build-knowledge.js` turns the written pages in `knowledge/` and the type data of the API into a knowledge base in `dist/knowledge/`: a page for each group of functions with a section for each function, and the indexes. `{{x}}` is filled in here. `{{{x}}}` becomes `{{x}}` for the second step.

**When a page is read** `template.js` fills in what is true here: permissions, config files, failed runs, the commands a rune has. Only pages with `knowledge_base_template: mustache` have this step, and it is the only one that pages of packages have.

A value is found out only when a page names it, because some cost a sandbox. **A name nobody provides is an error on every level**, unlike in ordinary Mustache: an early version showed "no permission yet" for a rune that had one, because a missing value had become an empty list. Only names that depend on the project, such as the commands of a rune, may be missing, and only in a section. So a page can leave out a command the project turned off, and a typo is still found.

## One source, two forms

`docs utils`, `library`, `globals`, `exports` and `rune` give the same facts as `docs read` or, with `--format json`, as data. Both come from `dist/knowledge/`: the pages, and `api.json` with the parameters, types and permissions they were made from. A permission is read from the description, `` Requires `fs.read:<path>` ``; a test fails when a function asks for one that is not found.

Libraries are read when they are opened. `library-types.js` finds the members of a type file without the TypeScript compiler, which users do not have, so parameters stay inside the signature. A file it does not understand is shown whole.

## References

The end of a reference says how much: `utils/` a folder, `utils/fs#` an outline, `utils/fs` a page, `utils/fs#stat` a section, `utils/fs#read*` those that match. Several go into one call, and that is on purpose the only batching there is. An unknown one is reported, the others are still given, and the status is 1.

A plugin called like a folder of crunes, or like another plugin, is found by its full name.

## Help of runes

**`docs rune` boots a real isolate.** To show a rune's arguments it creates a throwaway sandbox, evaluates the whole module, and calls the `args()` export. The schema shown is therefore exactly the schema the rune would use, including one built dynamically, which static AST parsing could not guarantee.

It discloses in levels, so a rune with a deep command tree does not flood an agent's context: every rune with its commands, one rune (`knowledge-base`), one command (`knowledge-base.read`), or all that match (`'knowledge-base.*'`). In-rune `rune.helpText()` and `rune.helpSection()` use the same renderer, which keeps a rune's own `--help` consistent with the CLI's view of it. A rune whose schema fails to build is reported in the index and does not prevent the others from listing.

## Gotchas

**`docs rune` runs the entire module, not just `args()`.** Module-body side effects execute and permission checks apply. A rune that opens a connection at import time does so every time someone asks what its arguments are. Side-effectful code belongs inside `run()`. A page that names `{{rune.…}}` does the same.

**Changes to types have a lag of one build.** A method added to a `.d.ts` in `src/rune/api/types-*` is not documented until `npm run build`, and a changed page not until `node build.mjs`. Running TypeDoc on demand would make every lookup slow.

**A new global or export needs a line in `knowledge/groups.json`,** which sorts them into pages. A test names the one that is missing. Words that people search for and a function does not say go into `knowledge/words.json`.

**`exports/run` is about the function `run(args)` of a rune file,** not about the command `crunes run`. The same goes for `exports/repl`.
