import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@deepseek-ai/dsh-llm': resolve(import.meta.dirname, 'src/shims/dsh-llm.ts'),
      '@deepseek-ai/dsh-home-paths': resolve(import.meta.dirname, 'src/shims/dsh-home-paths.ts'),
    },
  },
  test: {
    include: ['tests/**/*.spec.ts'],
    environment: 'node',
  },
})
