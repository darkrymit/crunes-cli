---
type: module
title: package
description: Installing plugins and libraries against two storage layers — a machine-wide registry recording what is installed, consented to and trusted, and per-project maps recording what is enabled here.
tags: [module, plugin, library, consent, trust]
resource: src/package/
---

# package

Install, uninstall, enable, disable, update and trust, the same for each kind of package: `kinds.js` says which kinds there are and which list each is kept in. Plugins can also be scaffolded. The model — composite keys, consent snapshots, install-once-enable-per-project — is [a shared concept](knowledge-base:crunes/concepts/plugin.md); this document covers how the module implements it.

## Two layers

**`<store>/packages.json`** records every plugin and library installed on the machine: where its files live, which version, and the permission patterns the user consented to.

**The project's `plugins` and `libraries` maps** record which of those are enabled here, as `{"marketplace@name": true}`.

Installing writes both. Uninstalling removes from both. The map form is what allows a project to set `false` against a plugin a global config layer enabled — see [core's merge rules](/modules/core.md).

## Local installs go through a local marketplace

There is no `crunes plugin install ./path`. A local plugin is registered as a marketplace first, then installed by `marketplace@name`.

This keeps **one resolution contract** rather than two: every install, from every source, resolves through a marketplace index. For a local-type source the plugin directory is used in place with no copy, so edits take effect with no reinstall — which is the development loop this buys.

## Consent is a snapshot and a diff

Every approved pattern is stored at install. On update the new manifest is diffed against that snapshot and **only new or escalated patterns are shown**; already-approved ones are never re-asked.

The snapshot is keyed **per rune, not per plugin**. Adding a rune to a plugin is a new capability boundary and triggers consent even when every existing rune is untouched.

The trade is against consent fatigue: a user re-approving an unchanged list on every patch release stops reading it, and a prompt nobody reads protects nothing.

## Native code is trusted per content, not per install

Install consent covers sandbox grants, so it does not make code outside the sandbox runnable. `trust.js` knows the native parts of a package, the script runes of a plugin and the native half of a library, and treats them alike. A registry entry's `trusted` holds a hash of how they are declared and one per file, which is why a refusal can name what changed.

**The files are the whole folder of each part**, without `node_modules`, `__pycache__` and names that start with a dot. A script at the root of a package therefore covers all of it. Native code that writes into its own folder ends its own trust.

It is checked on every run and carried across an update, which is safe because it is pinned to content: an update that changes nothing keeps it. The npm packages the code uses are not covered.

**Only an answer at the prompt grants trust during an install.** With `-y` or without a terminal nobody has read the code, so the package is installed and its native code stays off.

## Gotchas

**The manifest is `.crunes-package/manifest.json` in the folder the marketplace names as `source`**, and its `kind` must match the list it is offered in.

**`@plugin/**` resolves to the plugin's install directory, not the project.** Plugin runes get that read grant automatically. One that tries to read project files without declaring `fs.read:./**` **does not error** — the read returns nothing and the rune carries on with empty data. This is the subtlest failure in the plugin system.

**A rune must export `run`, and this is not checked at install.** A plugin still exporting the old `use` signature installs cleanly and fails at first invocation with *Rune does not export a run() function*.

**Bare plugin names resolve against the project first.** A bare name is matched against the plugins enabled here before a global ambiguity error is raised, so a same-named plugin installed elsewhere on the machine does not block resolution. Genuine ambiguity still refuses and prints the qualified forms.
