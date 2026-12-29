# docs

What `crunes docs` shows: the knowledge that ships with crunes and its packages, and the help of runes. Full docs: `docs/knowledge-bases/crunes-cli/modules/docs.md`

## Files

- **knowledge/** — The written pages, `groups.json` (which global or export stands on which page) and `words.json` (words a function should also be found by).
- **build-knowledge.js** — `buildKnowledge({ capabilities })` — step one, at build time: written pages and type data become the files of `dist/knowledge/` and `api.json`.
- **ts-walker.js**, **ts-formatter.js**, **api-pages.js** — TypeDoc JSON to members, members to text, members to sections with their permissions.
- **template.js** — `render(text, values)`, `renderFirst`, `namesIn`, `open` — Mustache that refuses a name without a value.
- **values.js** — `valuesFor(names, context)` — what a page can fill in when it is read.
- **catalog.js** — `openCatalog({ projectRoot, configRoot })` — all pages and folders there are here; `readApi()`.
- **references.js** — `resolve(reference, catalog)` — what `utils/fs#read*` stands for.
- **search.js**, **show.js** — finding, and printing as text or JSON.
- **library-types.js** — `readTypes(source)` — the members of a library's type file, without TypeScript.
- **markdown.js** — front matter, sections, links, first sentences.
- **help-render.js** — the help of runes. Shared with the sandbox (`utils.rune.helpText`), which is why it must declare zero imports.
- **commands/** — `list`, `read`, `search`, `utils`, `library`, `globals`, `rune`.

## Related Modules

- `rune/isolation` — `getArgsSchema` runs the rune's `args()` export inside a sandboxed isolate to extract the schema.
- `rune/permissions` — `computeEffectivePermissions` is called before `getArgsSchema` to pass the correct permission checker.
- `core` — `loadConfig` and `getRune` resolve rune entries.
- `shared` — `output` is used for error and warning reporting.
