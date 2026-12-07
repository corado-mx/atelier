// @ts-check
import comments from '@eslint-community/eslint-plugin-eslint-comments/configs';
import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import jsdoc from 'eslint-plugin-jsdoc';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/** TypeScript sources; these get the type-aware rules. */
const tsFiles = ['**/*.{ts,mts,cts,tsx}'];

/** JavaScript sources; these get every rule that needs no type information. */
const jsFiles = ['**/*.{js,mjs,cjs,jsx}'];

/** Production code, which must document every declaration. */
const srcFiles = ['**/src/**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}'];

/** Production JavaScript, which declares types in JSDoc. */
const jsSrcFiles = ['**/src/**/*.{js,mjs,cjs,jsx}'];

/** Production TypeScript, where type assertions other than `as const` are banned. */
const tsSrcFiles = ['**/src/**/*.{ts,mts,cts,tsx}'];

/**
 * Test code: a package's `test` folder, whose shared code sits in `test/src`. A `test` folder
 * inside `src` is production code and keeps every rule.
 */
const testFiles = ['**/test/**', '!**/src/**/test/**'];

/** Tool config files whose tools read a default export. */
const toolConfigFiles = [
  '**/*.config.{js,mjs,cjs,ts,mts,cts}',
  '**/.dependency-cruiser.{js,mjs,cjs}',
];

/** Production and test folders, where a file named like a tool config is still ordinary code. */
const codeFolders = ['**/src/**', '**/test/**'];

/**
 * The `no-restricted-syntax` entries for the coding guidelines. ESLint replaces a rule's options
 * when a later config sets the same rule, so a config that adds entries must start from this list.
 */
export const guidelineSyntax = [
  {
    selector: 'TSEnumDeclaration',
    message: 'Use an `as const` object and a union type instead of an enum.',
  },
  {
    selector:
      ':matches(PropertyDefinition, MethodDefinition, AccessorProperty) > PrivateIdentifier',
    message: 'Use the `private` or `protected` modifier instead of a `#private` member.',
  },
  {
    selector: 'ExportNamedDeclaration[declaration=null]',
    message: 'Export at the declaration; export lists and re-exports are not allowed.',
  },
  {
    selector: 'ExportAllDeclaration',
    message: 'Import from the module that declares the value; `export *` builds a barrel.',
  },
];

/** The type-aware typescript-eslint presets, limited to TypeScript files. */
const strictTypeChecked = tseslint.configs.strictTypeChecked.map((config) => ({
  ...config,
  files: tsFiles,
}));

/**
 * The corado-mx coding guidelines as an ESLint flat config. Use it as the whole config, or spread
 * it first and add repository settings after it.
 * @type {import('eslint').Linter.Config[]}
 */
export const base = [
  {
    name: 'corado-mx/linter-options',
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
      reportUnusedInlineConfigs: 'error',
    },
  },
  { name: 'corado-mx/javascript', files: [...tsFiles, ...jsFiles], ...js.configs.recommended },
  ...strictTypeChecked,
  {
    name: 'corado-mx/type-information',
    files: tsFiles,
    languageOptions: { parserOptions: { projectService: true } },
    rules: {
      // node:test's test() and describe() return promises the runner awaits itself.
      '@typescript-eslint/no-floating-promises': [
        'error',
        {
          allowForKnownSafeCalls: [
            { from: 'package', package: 'node:test', name: ['test', 'it', 'describe', 'suite'] },
          ],
        },
      ],
    },
  },
  {
    name: 'corado-mx/javascript-globals',
    files: jsFiles,
    // Node's globals, so `no-undef` reports a misspelled name such as `procss`.
    languageOptions: { globals: { ...globals.node, ...globals.es2025 } },
  },
  {
    ...comments.recommended,
    name: 'corado-mx/disable-comments',
    files: [...tsFiles, ...jsFiles],
    rules: {
      ...comments.recommended.rules,
      '@eslint-community/eslint-comments/require-description': 'error',
    },
  },
  {
    name: 'corado-mx/guidelines',
    files: [...tsFiles, ...jsFiles],
    plugins: { '@typescript-eslint': tseslint.plugin },
    rules: {
      'no-restricted-syntax': ['error', ...guidelineSyntax],
      'no-restricted-exports': [
        'error',
        {
          restrictDefaultExports: {
            direct: true,
            named: true,
            defaultFrom: true,
            namedFrom: true,
            namespaceFrom: true,
          },
        },
      ],
      '@typescript-eslint/no-namespace': 'error',
      '@typescript-eslint/ban-ts-comment': [
        'error',
        {
          'ts-check': false,
          'ts-expect-error': { descriptionFormat: '^ [A-Z]+-\\d+: \\S' },
          'ts-ignore': true,
          'ts-nocheck': true,
          minimumDescriptionLength: 10,
        },
      ],
    },
  },
  {
    name: 'corado-mx/no-casts',
    files: tsSrcFiles,
    ignores: testFiles,
    rules: {
      '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }],
    },
  },
  {
    name: 'corado-mx/jsdoc',
    files: srcFiles,
    ignores: testFiles,
    plugins: { jsdoc },
    rules: {
      'jsdoc/require-jsdoc': [
        'error',
        {
          publicOnly: false,
          exemptEmptyConstructors: false,
          exemptEmptyFunctions: false,
          checkConstructors: true,
          checkGetters: true,
          checkSetters: true,
          require: {
            ClassDeclaration: true,
            ClassExpression: true,
            FunctionDeclaration: true,
            MethodDefinition: true,
          },
          contexts: [
            'PropertyDefinition',
            'VariableDeclarator > ArrowFunctionExpression',
            'VariableDeclarator > FunctionExpression',
            'ExportNamedDeclaration > TSInterfaceDeclaration',
            'ExportNamedDeclaration > TSTypeAliasDeclaration',
            'ExportNamedDeclaration > TSInterfaceDeclaration > TSInterfaceBody > TSPropertySignature',
            'ExportNamedDeclaration > TSInterfaceDeclaration > TSInterfaceBody > TSMethodSignature',
            'ExportNamedDeclaration > TSTypeAliasDeclaration > TSTypeLiteral > TSPropertySignature',
            'ExportNamedDeclaration > TSTypeAliasDeclaration > TSTypeLiteral > TSMethodSignature',
          ],
        },
      ],
      'jsdoc/require-description': ['error', { contexts: ['any'], exemptedBy: ['inheritdoc'] }],
    },
  },
  {
    name: 'corado-mx/jsdoc-javascript',
    files: jsSrcFiles,
    ignores: testFiles,
    rules: {
      // JavaScript has no type syntax, so a bare `@type`, `@typedef` or `@callback` block is how it
      // declares a type; the properties carry the text. TypeScript declares types in code instead.
      'jsdoc/require-description': [
        'error',
        { contexts: ['any'], exemptedBy: ['inheritdoc', 'type', 'typedef', 'callback'] },
      ],
    },
  },
  {
    name: 'corado-mx/tool-configs',
    files: toolConfigFiles,
    ignores: codeFolders,
    rules: { 'no-restricted-exports': 'off' },
  },
  { ...prettier, name: 'corado-mx/prettier' },
];
