import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // Many tests start real programs, which takes seconds on a busy computer.
    testTimeout: 15_000,
    setupFiles: ['./test/setup.js'],
    exclude: [...configDefaults.exclude, 'e2e/**'],
  },
})
