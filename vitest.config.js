import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    setupFiles: ['./test/setup.js'],
    exclude: [...configDefaults.exclude, 'e2e/**'],
  },
})
