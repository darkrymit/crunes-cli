import { defineConfig } from 'vitest/config'

// End-to-end tests drive the built program, so they run apart from the unit tests: `npm run test:e2e`.
export default defineConfig({
  test: {
    include: ['e2e/**/*.e2e.test.js'],
    testTimeout: 90_000,
    hookTimeout: 90_000,
  },
})
