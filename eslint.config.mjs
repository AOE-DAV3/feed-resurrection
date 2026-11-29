// Lint config for `npm run lint`. Catches undefined names and unused variables; no style rules.
const browser = ['document', 'window', 'navigator', 'chrome', 'indexedDB', 'crypto', 'fetch', 'URL', 'Blob', 'Response',
  'AbortController', 'TextEncoder', 'TextDecoder', 'CompressionStream', 'DecompressionStream', 'DOMParser', 'Intl',
  'setTimeout', 'clearTimeout', 'btoa', 'atob', 'confirm', 'console', 'structuredClone', 'HTMLMediaElement',
  'location', 'BarcodeDetector', 'Buffer', 'process', 'globalThis', 'performance', 'NodeFilter', 'localStorage', 'getComputedStyle', 'CSS', 'requestAnimationFrame', 'PerformanceObserver', 'MutationObserver', 'setInterval', 'clearInterval', 'KeyboardEvent', 'Event', 'DOMException'];
export default [
  { ignores: ['demo/data/**', 'app/data/**'] },
  {
    files: ['**/*.js', '**/*.mjs'],
    languageOptions: { ecmaVersion: 2025, sourceType: 'module', globals: Object.fromEntries(browser.map((k) => [k, 'readonly'])) },
    rules: { 'no-undef': 'error', 'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none' }] },
  },
];
