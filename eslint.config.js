import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['node_modules/**', '.data/**', '.netlify/**', '.agents/**', 'public/fonts/**'] },
  js.configs.recommended,
  { languageOptions: { ecmaVersion: 2023, sourceType: 'module', globals: { ...globals.node } } },
  { rules: { 'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }], 'no-empty': ['error', { allowEmptyCatch: false }] } },
];
