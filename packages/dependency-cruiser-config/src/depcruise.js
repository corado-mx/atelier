// @ts-check

/**
 * The import rules for the corado-mx package layout. Paths match at any depth, so the same rules
 * hold in a single package and at the root of a monorepo.
 * @type {import('dependency-cruiser').IForbiddenRuleType[]}
 */
export const forbidden = [
  {
    name: 'no-circular',
    comment: 'Circular imports hide the real order of initialisation; split the shared part out.',
    severity: 'error',
    from: {},
    to: { circular: true },
  },
  {
    name: 'src-not-to-test',
    comment: 'Production code never imports test code.',
    severity: 'error',
    from: { path: '(^|/)src/', pathNot: '(^|/)test/' },
    to: { path: '(^|/)test/' },
  },
  {
    name: 'test-kind-isolation',
    comment: 'A test kind imports only src and test/src, never the folder of another kind.',
    severity: 'error',
    from: { path: '(^|/)test/([^/]+)/' },
    to: { path: '(^|/)test/', pathNot: '(^|/)test/(src|$2)/' },
  },
];

/**
 * A complete dependency-cruiser config: the rules above, with type-only imports counted and
 * installed packages not followed. Export it as the default from `.dependency-cruiser.mjs`.
 * @type {import('dependency-cruiser').IConfiguration}
 */
export const depcruiseConfig = {
  forbidden,
  options: {
    doNotFollow: { path: '(^|/)node_modules/' },
    exclude: { path: '(^|/)node_modules/' },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs', '.jsx', '.json'],
    },
  },
};
