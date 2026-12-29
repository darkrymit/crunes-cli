# template

Rune template management: list available templates from local config or installed plugins, apply a template to scaffold a new rune, or create a new template folder and register it. Full docs: `docs/knowledge-bases/crunes-cli/modules/template.md`

## Files

- **commands/list.js** — `handler({ source, format, plain, projectRoot })` — lists templates from project config or a specific plugin, in md/json/plain format.
- **commands/apply.js** — `handler({ ref, key, path, name, description, yes, projectRoot })` — copies a template folder to the project and registers it as a rune in config; a script template is shown and approved first. `resolveTemplate(sourceName, templateName, projectRoot)` — resolves a template from project shortcuts or plugins.
- **commands/create.js** — `handler({ name, path, lang, templateName, description, yes, projectRoot, configRoot })` — creates a new template folder and registers it in project config. `templateStub(name)` — generates a template rune code stub.

## Related Modules

- `core` — `loadConfig` provides the project's local template registrations.
- `plugin` — `loadRegistry` and `loadManifest` are used to discover templates from installed plugins.
- `shared` — `output` is used for error and success reporting.
