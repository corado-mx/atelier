// @ts-check

/**
 * Root options that make knip strict: an export used only in its own file counts as unused, and a
 * config hint fails the run.
 * @satisfies {import('knip').KnipConfiguration}
 */
export const knipOptions = {
  ignoreExportsUsedInFile: false,
  treatConfigHintsAsErrors: true,
};

/**
 * Entry and project files for one package in the corado-mx layout. Production code is `src`; test
 * files are entries only outside `--production` mode.
 * @satisfies {import('knip').WorkspaceProjectConfig}
 */
export const knipWorkspace = {
  entry: ['test/**/*.{test,spec}.{js,mjs,ts,mts,tsx}'],
  project: ['src/**/*.{js,mjs,ts,mts,tsx}!', 'test/**/*.{js,mjs,ts,mts,tsx}'],
};
