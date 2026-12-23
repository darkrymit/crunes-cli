import { readFileSync } from 'node:fs'
import ivm from 'isolated-vm'

/** Throw if a sandboxed rune's file cannot be read as code. Nothing in it runs, and no import is followed. */
export function assertSyntax(file) {
  const isolate = new ivm.Isolate({ memoryLimit: 32 })
  try {
    isolate.compileModuleSync(readFileSync(file, 'utf8'), { filename: file })
  } finally {
    isolate.dispose()
  }
}
