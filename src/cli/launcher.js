#!/usr/bin/env node
// Built to dist/cli.js. The program itself is one CommonJS file beside it: there, each part and
// each Node module loads on first use, and Node keeps the compiled code between runs.
import { createRequire, enableCompileCache } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'

// In crunes' own folder, because a cache in a shared temporary folder could be filled by someone else.
enableCompileCache(join(process.env.CRUNES_STORE ?? join(homedir(), '.crunes'), 'compile-cache'))
createRequire(import.meta.url)('./crunes.cjs')
