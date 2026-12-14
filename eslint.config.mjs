// Lint settings: catches misspelled or missing names (no-undef). Run with: npm run lint
const browser = ["chrome","self","indexedDB","document","window","location","history","DOMParser","Highlight","CSS","matchMedia","getComputedStyle","Node","NodeFilter","requestAnimationFrame","cancelAnimationFrame","MutationObserver","IntersectionObserver","WikiCheckHL","WikiCheckSources","WikiCheckResearch","WikiCheckVerify","WikiCheckMatch","WikiCheckClaim","WikiCheckScoring","WikiCheckPanelStyle","WikiCheckUtil","WikiCheckDemo","computeScores","alert","HTMLElement","Element","ResizeObserver","innerWidth","innerHeight","scrollX","scrollY","Image","importScripts","screen","open","caches","crypto"];
const shared = ['console', 'fetch', 'URL', 'URLSearchParams', 'AbortSignal', 'TextDecoder', 'performance', 'Blob', 'Response',
  'navigator', 'Event', 'CustomEvent', 'KeyboardEvent', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval',
  'structuredClone', 'queueMicrotask', 'Intl'];

export default [
  { ignores: ['lib/**', 'dist/**', 'node_modules/**'] },
  {
    files: ['**/*.js'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: Object.fromEntries([...browser, ...shared].map((k) => [k, 'readonly']))
    },
    rules: {
      'no-undef': 'error',
      'no-use-before-define': ['error', { functions: false, classes: false, variables: true }]
    }
  },
  {
    // Node test suites: they fake Chrome and the page on globalThis.
    files: ['tests/**/*.mjs', 'eslint.config.mjs'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: Object.fromEntries([...shared, 'process', 'Buffer', 'globalThis', 'TextEncoder', 'AbortController'].map((k) => [k, 'readonly']))
    },
    rules: { 'no-undef': 'error' }
  }
];
