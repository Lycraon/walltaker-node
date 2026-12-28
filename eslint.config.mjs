// eslint.config.js
import { defineConfig } from 'eslint/config';
import js from '@eslint/js';
import prettierConfig from "eslint-config-prettier/flat";
import tseslint from 'typescript-eslint';
import globals from 'globals';
import n from 'eslint-plugin-n';

export default defineConfig([
  {
    files: [
      '**/*.{js,jsx,mjs,cjs}',
      '**/*.{ts,tsx,mts,cts}',
    ],
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/build/**',
      'vendor/**',
      'tmp/**',
    ],
    plugins: {
      n,
    },
    extends: [
      js.configs.recommended,
      tseslint.configs.recommendedTypeChecked,
      //tseslint.configs.stylistic,
      //tseslint.configs.strict,
    ],
    languageOptions: {
      ecmaVersion: 2021,
      sourceType: 'module',
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    rules: {
      quotes: [
        'warn',
        'single',
      ],
      // Require semicolons
      semi: [
        'error',
        'always',
      ],

      // Warn about unused variables
      '@typescript-eslint/no-unused-vars': 'warn',
      '@typescript-eslint/consistent-type-imports': 'warn',
      '@typescript-eslint/strict-boolean-expressions': [
        'error',
        {
          allowString: false,
          allowNumber: false,
          allowNullableString: false,
          allowNullableNumber: false,
          allowNullableBoolean: false,
          allowNullableEnum: false,
          allowAny: false,
        },
      ],
      '@typescript-eslint/no-unnecessary-condition': 'error',
      'n/prefer-node-protocol': 'warn',
    },
  },
  prettierConfig,
]);
