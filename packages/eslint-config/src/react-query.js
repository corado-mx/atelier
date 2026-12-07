// @ts-check
import { base, guidelineSyntax } from './base.js';

/**
 * Matches an object key written as a name or as a string.
 * @param {string} name The key.
 * @returns {string} An esquery attribute selector.
 */
const key = (name) => `:matches([key.name='${name}'], [key.value='${name}'])`;

/** The deprecated loader methods, as a regular expression for esquery. */
const deprecatedLoaders = '/^(ensureQueryData|prefetchQuery|fetchQuery)$/';

/** An `onError` that is really there: not `undefined` and not `null`. */
const realOnError = `Property${key('onError')}:not([value.type='Identifier'][value.name='undefined']):not([value.type='Literal'][value.raw='null'])`;

/** The TanStack Query patterns that make an app wait, poll or lose a change. */
const querySyntax = [
  {
    selector: `ObjectExpression > Property${key('refetchInterval')}:not([value.value=false])`,
    message:
      'Push, never poll: update the cache from server-sent events instead of refetchInterval.',
  },
  {
    selector: `:matches(MemberExpression[property.name=${deprecatedLoaders}], MemberExpression[property.value=${deprecatedLoaders}], ObjectPattern > Property[key.name=${deprecatedLoaders}], ObjectPattern > Property[key.value=${deprecatedLoaders}])`,
    message:
      'Use queryClient.query(), which returns cached data at once; ensureQueryData, prefetchQuery and fetchQuery are deprecated.',
  },
  {
    selector: `ObjectExpression:has(> Property${key('onMutate')}):not(:has(> ${realOnError})):not(:has(> SpreadElement))`,
    message:
      'An optimistic onMutate needs an onError beside it that restores the cache and says why.',
  },
];

/**
 * The base config plus the "How apps feel" rules for apps that use TanStack Query. Use it in place
 * of `base`, not after it: it carries the base rules, because ESLint replaces a rule's options when
 * a later config sets the same rule.
 * @type {import('eslint').Linter.Config[]}
 */
export const reactQuery = [
  ...base,
  {
    name: 'corado-mx/react-query',
    files: ['**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}'],
    rules: { 'no-restricted-syntax': ['error', ...guidelineSyntax, ...querySyntax] },
  },
];
