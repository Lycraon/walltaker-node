// eslint.config.js
import { defineConfig } from 'eslint/config';
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';
import n from 'eslint-plugin-n';

export default defineConfig([
  {
    files: ['**/*.{js,mjs,cjs,ts}'],
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/build/**',
      'vendor/**',
      'tmp/**',
      'log/**',
    ],
    plugins: {
      n
    },
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 2021,
      sourceType: 'module',
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    rules: {
      quotes: ['warn', 'single'],
      // Require semicolons
      semi: ['error', 'always'],

      // Warn about unused variables
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': 'warn',
      '@typescript-eslint/consistent-type-imports': 'warn',
      'n/prefer-node-protocol': 'warn',
    },
  },
]);
