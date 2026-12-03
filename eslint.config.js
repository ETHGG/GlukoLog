// Prüfung auf nicht definierte Namen (Stolperfalle 12) und offensichtliche Fehler.
import globals from 'globals';

export default [
  {
    files: ['js/**/*.js'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'module', globals: { ...globals.browser } },
    rules: { 'no-undef': 'error', 'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none' }], 'no-dupe-keys': 'error', 'no-unreachable': 'error', 'no-irregular-whitespace': ['error', { skipStrings: false, skipRegExps: false, skipTemplates: false, skipComments: false }] }
  },
  {
    files: ['js/theme-boot.js'],
    languageOptions: { sourceType: 'script' }
  },
  {
    files: ['sw.js'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'script', globals: { ...globals.serviceworker } },
    rules: { 'no-undef': 'error' }
  }
];
