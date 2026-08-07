import { defineConfig } from 'vitest/config'
import path from 'node:path'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    exclude: ['node_modules', '.next'],
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      // `server-only` throws when imported outside a Next server bundle, which
      // would fail every test touching src/lib/auth or src/lib/rate-limit.
      // Stubbing it here keeps the guard in place for real builds while
      // letting the pure logic be tested.
      'server-only': path.resolve(__dirname, './src/lib/__tests__/server-only-stub.ts'),
    },
  },
})
