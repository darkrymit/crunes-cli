---
type: recipe
title: Write a library
description: "A package of functions that runes import as @lib/<name>, sandboxed or with a part that uses Node."
---
# Write a library

## The manifest

Saved at `.crunes-package/manifest.json`:

```json
{
  "format": "1",
  "kind": "library",
  "main": "src/index.js",
  "native": "native/index.js",
  "types": "index.d.ts",
  "dependencies": { "some-driver": "1.2.3" }
}
```

- `main` runs in the rune's sandbox, and its exports are what runes import. It may use its own files, `@utils` and its `dependencies`.
- `native` is optional. Leave it out unless the sandbox cannot do the job: without it, users have nothing to trust.
- `types` is its documentation. `crunes docs library <name>` makes a page with a section for each member from it, so give each a comment, and name the permission in it: ``Requires `notes.open:<title>` permission.``
- Offer it under `libraries` in `.crunes-package/marketplace.json`. The name there is the name to import. If published on npm, list `".crunes-package/"` in `package.json`'s `"files"`.
- A plugin or library that needs others lists them: `"libraries": ["db"]`.

## The part that uses Node

```js
export default $ => ({
  open: {
    permission: title => `notes.open:${title}`,
    run: async title => {
      const { default: driver } = await $.import('some-driver')
      const book = await driver.open(title, { signal: $.signal })
      return $.handle({ add: line => book.add(line), close: () => book.end() })
    },
  },
})
```

`main` reaches it with `import native from '@native'`, as `native.open(title)`.

- Every function needs a `permission` that starts with `<name>.` and has a value after the colon. Leave secrets out of it: it is shown in messages and configs.
- `$.handle(methods)` returns something that stays open. crunes calls its `close` when the rune forgets.
- `$.import(package)` finds what `dependencies` lists. A plain `import` may not. Pin exact versions: trust does not cover packages.
- Return only text, numbers, dates, `Uint8Array`, lists, plain objects, streams and handles. Turn a driver's own objects into plain ones first.
- Anything that takes a callback, such as a transaction, belongs in `main`: a function cannot leave the sandbox.
- Keep this half in a folder of its own. Trust covers that whole folder, and writing into it ends the trust.

## Test a rune that uses one

Give it a stand-in before importing the rune: `setupCrunesTest({ libraries: { notes: { notes: { open: async () => … } } } })`, then `await import('…')`.
