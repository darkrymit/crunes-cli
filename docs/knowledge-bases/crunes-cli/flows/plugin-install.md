---
type: flow
title: crunes plugin install
description: Resolve from a marketplace, stage, validate the manifest, take consent, then write both registries — with provenance required at the front and staging cleanup guaranteed at the back.
tags: [flow, plugin, install, consent]
resource: src/package/install.js
---

# `crunes plugin install`

A trust-and-validate pipeline. Nothing is registered until the manifest has been read and the user has agreed to what it asks for.

```mermaid
flowchart TD
    start([crunes plugin install marketplace@plugin]) --> parse_arg[split into marketplace and plugin name]
    parse_arg --> resolve_source[look up the marketplace, read its index,<br/>return the resolved source]
    resolve_source --> classify{source type}
    classify -->|local| stage_local[use the source directory in place]
    classify -->|remote| stage_remote[download into a temp directory]
    stage_local --> load_manifest[read and validate .crunes-package/manifest.json]
    stage_remote --> load_manifest
    load_manifest --> consent[show every declared permission<br/>and the native code]
    consent --> agreed{accepted?}
    agreed -->|no| finished([done])
    agreed -->|yes| to_cache[copy a remote package into the permanent cache path,<br/>install its npm packages]
    to_cache --> write_registry[write the registry with consented patterns;<br/>an answer at the prompt also records trust]
    write_registry --> enable_project[enable the package in the project config]
    enable_project --> libraries[install the libraries it names that are missing]
    libraries --> finished
```

## Provenance is required, not preferred

`installPackage` throws immediately without a marketplace name. It installs plugins and libraries alike; this page says *plugin* for both. **There is no `./path` install bypass.**

Every installed plugin must trace to a named marketplace source, because a consent record is only meaningful if it is tied to an auditable origin. A plugin under development follows the same path as a remote one — the difference is entirely in what the marketplace source resolves to, not in the pipeline.

## Staging is deliberately asymmetric

**Local sources are used in place.** The resolved path *is* the cache directory; nothing is downloaded and nothing is deleted. That is what makes edits to a plugin under development take effect with no reinstall.

**Remote sources stage into a temp directory**, are validated there, and are copied to `<store>/plugins/<marketplace>/<name>/<version>`, or `libraries`, only after the manifest passes. The temp directory is removed in a `finally`, so a failure at any later step leaves nothing behind.

The asymmetry is the point: cleanup that deleted a local source would delete the user's working copy.

## Validation precedes consent, which precedes registration

Order matters at each step.

**The manifest is validated first**, so a malformed plugin fails with field-level detail before the user is asked to approve anything. Staging cleanup runs before the error reaches the caller.

**Consent is then taken against the declared permissions.** Nothing has been written by then, so declining only reports *not installed*, exiting 0 — a refusal is a valid outcome, not an error.

**Accepting freezes the per-rune allow patterns** as `consentedPermissions` in the registry entry. That snapshot is what a later update diffs against, so only new or escalated patterns are ever re-shown — see [package](/modules/package.md).

## Two registries, written last

The global registry records what is installed on the machine; the project config records that it is enabled here. Both are written only after consent.

The project write uses an atomic temp-file rename, and **silently skips when there is no project config** — installing from a rootless directory registers the plugin on the machine without enabling it anywhere. With `-g` the target is the global config, which is created when absent. A config that exists but cannot be read or written fails the install loudly.
