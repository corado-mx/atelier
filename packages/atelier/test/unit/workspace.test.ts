import { describe, expect, it } from 'vitest';
import { workspacePackages } from '../../src/install/workspace.ts';
import { fakeFiles } from '../src/fakes/files.ts';

describe('workspacePackages', () => {
  it('reads pnpm-workspace.yaml globs and exclusions', () => {
    const files = fakeFiles({
      '/r/pnpm-workspace.yaml':
        "packages:\n  - 'packages/*'\n  - apps/**\n  - '!packages/skip'\n\ncatalog:\n  x: 1\n",
      '/r/packages/a/package.json': '{}',
      '/r/packages/skip/package.json': '{}',
      '/r/packages/nomanifest/README.md': '',
      '/r/apps/web/site/package.json': '{}',
      '/r/other/package.json': '{}',
    });
    expect(workspacePackages(files, '/r')).toEqual(['apps/web/site', 'packages/a']);
  });

  it('finds manifests below the root without a workspace file, skipping hidden and build folders', () => {
    const files = fakeFiles({
      '/r/package.json': '{}',
      '/r/tools/py/pyproject.toml': '',
      '/r/node_modules/x/package.json': '{}',
      '/r/.hidden/package.json': '{}',
    });
    expect(workspacePackages(files, '/r')).toEqual(['tools/py']);
  });
});
