// @ts-check
import { base, guidelineSyntax } from './base.js';

/** The TanStack Query patterns that make an app wait, poll or lose a change. */
const querySyntax = [
  {
    selector: "Property[key.name='refetchInterval']",
    message:
      'Push, never poll: update the cache from server-sent events instead of refetchInterval.',
  },
  {
    selector: 'MemberExpression[property.name=/^(ensureQueryData|prefetchQuery|fetchQuery)$/]',
    message:
      'Use queryClient.query(), which returns cached data at once; ensureQueryData, prefetchQuery and fetchQuery are deprecated.',
  },
  {
    selector:
      "ObjectExpression:has(> Property[key.name='onMutate']):not(:has(> Property[key.name='onError']))",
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
