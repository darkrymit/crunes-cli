---
type: reference
title: Permissions
description: "How a rune is granted files, commands and hosts, also for a rune of a plugin."
---
# Permissions

Runes do not have direct access to Node.js APIs. A rune entry names its module in a `run` block, and the grants for it inside that block in `.crunes/config.json`. Nothing is found by convention: a rune runs only the module its entry names.
```json
{
  "runes": {
    "my-rune": {
      "name": "My Rune",
      "description": "Does something useful",
      "vars": { "api_url": "https://example.com" },
      "run": {
        "command": ".crunes/runes/my-rune/src/index.rune.js",
        "permissions": { "allow": ["fs.read:src/**", "fs.write:dist/**", "shell.run:git *"] }
      }
    }
  }
}
```

A rune has a REPL only when its entry declares a `repl` block, with its own grants — `repl` does not inherit from `run`:
```json
{
  "runes": {
    "my-shell": {
      "run":  { "command": ".crunes/runes/my-shell/src/index.rune.js", "permissions": { "allow": ["sqlite.read:./state::db"] } },
      "repl": { "command": ".crunes/runes/my-shell/src/index.rune.js", "permissions": { "allow": ["sqlite.read:./state::db", "sqlite.write:./state::db"] } }
    }
  }
}
```
A block written as a string is shorthand for `{ "command": … }`.

To grant a **plugin** rune extra permissions or vars from the project side (plugin runes have no `runes.<key>` entry of their own), add an entry keyed by the fully-qualified `"marketplace@plugin:runeKey"` string — **this must always be the full form, never the bare plugin name**, since two enabled plugins could share a bare name and a bare-form key can never resolve to anything (config loading rejects a bare-form key outright).
```json
{
  "plugins": { "my-market@my-plugin": true },
  "runes": {
    "my-market@my-plugin:deploy": {
      "vars": { "region": "us-east-1" },
      "run": {
        "permissions": { "allow": ["fs.read:src/**"] }
      }
    }
  }
}
```

## Grammar

A permission is a kind and, for most, a value: `fs.read:src/**`. Some values have two parts with `::` between them:

- `fs.read:src/**`, `fs.write:dist/**`: paths from the project root. `fs.glob:<pattern>` is the pattern itself.
- `http.fetch:GET::https://api.github.com/*`: the method, then the address.
- `sqlite.read:./state::db`: the place, then the name of the database. `cache.read` is the same.
- `shell.run:git *`: a program and its arguments. `rune.run:<key>`: another rune.
- `module:<package>`: an npm package a sandboxed rune imports.
- `<library>.<kind>:<value>`: defined by a library, see its page.

Which one a function needs is in its page, and as data in `crunes docs utils <function> --format json`.

## Without asking

- A rune of a project may read `.crunes/**` and use `@local-cache` and `@local-sqlite`.
- A rune of a plugin may use its own folder, `@plugin/`, and `@global-plugin-cache` and `@global-plugin-sqlite`. It does not get `@local-*` without a permission.

## Changing a list

A plain `allow` or `deny` replaces the list it inherits, also what a plugin comes with. `allow+` and `deny+` add, `allow-` and `deny-` take away. `deny` is checked first and always wins. `crunes doctor` reports a plain list that hides the permissions of a plugin.
