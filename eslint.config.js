import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'
import jsxA11y from 'eslint-plugin-jsx-a11y'

/**
 * The project had no linter, which is how it ended up with zero aria attributes,
 * unlabelled inputs and `outline-none` on every field.
 *
 * jsx-a11y is the point of this config: it catches most of that class of bug
 * mechanically, so the accessibility floor holds without anyone remembering it.
 */
export default tseslint.config(
  { ignores: ['dist/', 'dist-cli/', 'node_modules/', 'coverage/'] },

  js.configs.recommended,
  ...tseslint.configs.recommended,

  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2023,
      globals: { ...globals.browser, ...globals.node },
    },
    plugins: {
      'react-hooks': reactHooks,
      'jsx-a11y': jsxA11y,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      ...jsxA11y.flatConfigs.recommended.rules,

      // The codebase's own convention: unused args are fine when prefixed.
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },

  {
    // The error boundary reports to the terminal the user started crate from,
    // and the CLI is a terminal program: console is its output device.
    files: ['cli/**/*.ts', 'server/**/*.ts', 'collector/**/*.ts', 'src/ui/feedback.tsx'],
    rules: { 'no-console': 'off' },
  },

  {
    files: ['src/**/*.{ts,tsx}'],
    rules: { 'no-console': 'error' },
  },
)
