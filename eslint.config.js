// @ts-check
import js from '@eslint/js'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['dist/', 'node_modules/', '.cache/', 'test/openwebui/', 'test/smoke/'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // DevTools console snippets run in the chatgpt.com page (browser + DevTools globals).
    files: ['tools/console/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: { window: 'readonly', document: 'readonly', location: 'readonly', fetch: 'readonly', URL: 'readonly', Blob: 'readonly', console: 'readonly', setTimeout: 'readonly', copy: 'readonly' },
    },
  },
  {
    // Node script that drives headless Chrome for the security audit.
    files: ['test/security/**/*.mjs'],
    languageOptions: { globals: { process: 'readonly', console: 'readonly', setTimeout: 'readonly', fetch: 'readonly', URL: 'readonly' } },
  },
  {
    rules: {
      // Exports must never reach anything but chatgpt.com: block ad-hoc network/eval primitives.
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      // Untrusted text (chat titles) must never be parsed as HTML in the panel.
      'no-restricted-properties': [
        'error',
        { property: 'innerHTML', message: 'Use textContent / DOM nodes.' },
        { property: 'outerHTML', message: 'Use textContent / DOM nodes.' },
        { property: 'insertAdjacentHTML', message: 'Use DOM nodes.' },
      ],
    },
  },
)
