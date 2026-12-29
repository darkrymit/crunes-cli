# package

Installing, enabling, updating and trusting packages: plugins, which give runes, and libraries, which runes import from. Full docs: `docs/knowledge-bases/crunes-cli/modules/package.md`

## Files

- **kinds.js** — the kinds of packages and the list each is kept in; `neededLibraries(key, manifest)`.
- **registry.js** — what is installed on this computer: `loadRegistry()`, `registerPackage(kind, entry)`, `removePackage(kind, key)`, `resolvePackageKey(nameOrKey, registry, kind)`.
- **manifest.js** — `loadManifest(dir, kind)` reads and checks a `.crunes-package/manifest.json`.
- **install.js** — `installPackage(source, projectDir, offered, options)`, also for updates, and `uninstallPackage(kind, key, projectDir, options)`.
- **consent.js** — what is asked before an install or update.
- **trust.js** — the code of a package that runs outside the sandbox: `nativeParts`, `trustOf`, `recordTrust`, `assertTrusted`, `describeNativeCode`.
- **deps.js** — installs the npm packages a package needs.
- **commands/** — one handler per command, each taking the `kind`; `create.js` is for plugins only.
