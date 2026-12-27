import { knipOptions, knipWorkspace } from '@corado-mx/knip-config';

export default {
  ...knipOptions,
  ignore: ['**/test/src/fixtures/**'],
  workspaces: {
    '.': {
      // Skill and repository scripts run as commands, so each one is an entry.
      entry: ['{scripts,.github/scripts,skills/*/scripts}/**/*.mjs'],
      project: ['{scripts,.github/scripts,skills/*/scripts}/**/*.mjs'],
      // design-doc's render.mjs imports these through a helper that knip cannot follow.
      ignoreDependencies: ['marked', 'highlight.js'],
      // restic-backup runs the restic program installed on the server, not an npm package.
      ignoreBinaries: ['restic'],
    },
    'packages/*': knipWorkspace,
    'packages/guard': {
      // The bundle's entry is production code; knip finds the build script through package.json.
      entry: [...knipWorkspace.entry, 'src/main.ts!'],
      project: [...knipWorkspace.project, 'scripts/**/*.ts'],
    },
    'packages/atelier': {
      // The CLI's entry is production code; knip finds the build script through package.json.
      entry: [...knipWorkspace.entry, 'src/main.ts!'],
      project: [...knipWorkspace.project, 'scripts/**/*.ts'],
    },
    'platform/cli': {
      // The platform CLI's entry is production code; knip finds the build script through package.json.
      entry: [...knipWorkspace.entry, 'src/main.ts!'],
      project: [...knipWorkspace.project, 'scripts/**/*.ts'],
    },
    'packages/ci-template': {
      // The template's files are copied into other repositories and run there.
      entry: [...knipWorkspace.entry, 'src/template/.github/scripts/*.mjs'],
      project: ['src/template/.github/scripts/*.mjs', 'test/**/*.js'],
    },
    'platform/telemetry': {
      // Telemetry scripts run as local CLI entrypoints; bws is a host binary.
      entry: ['scripts/*.mjs'],
      project: ['scripts/*.mjs'],
      ignoreBinaries: ['bws'],
    },
  },
};
