import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', 'coverage/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unnecessary-type-assertion': 'off',
      'no-console': 'off',
    },
  },
  {
    files: ['scripts/**/*.mjs'],
    rules: { 'no-undef': 'off' },
  },
  {
    // These patterns deliberately reject control characters and NUL bytes in
    // attacker-controlled commit metadata.
    files: ['src/action/inputs.ts', 'src/config/load.ts', 'src/lib/domain.ts', 'src/lib/email.ts'],
    rules: { 'no-control-regex': 'off' },
  },
);
