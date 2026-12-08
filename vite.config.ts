// Build 1 of 2: side panel page + background service worker (ES modules).
// The content script is built separately as a classic script (vite.content.config.ts),
// because Chrome does not load content scripts as ES modules.
import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

const root = resolve(import.meta.dirname, 'src')

export default defineConfig({
  root,
  publicDir: resolve(import.meta.dirname, 'public'),
  base: './',
  build: {
    outDir: resolve(import.meta.dirname, 'dist'),
    emptyOutDir: true,
    target: 'chrome116',
    sourcemap: false,
    modulePreload: false,
    rolldownOptions: {
      input: {
        sidepanel: resolve(root, 'sidepanel/index.html'),
        background: resolve(root, 'background/index.ts'),
      },
      output: {
        entryFileNames: (chunk) => (chunk.name === 'background' ? 'background.js' : 'assets/[name]-[hash].js'),
      },
    },
  },
  test: {
    root: import.meta.dirname,
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    environment: 'node',
  },
})
