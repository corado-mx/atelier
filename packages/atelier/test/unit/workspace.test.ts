import { describe, expect, it } from 'vitest';
import { workspacePackages } from '../../src/install/workspace.ts';
import { fakeFiles } from '../src/fakes/files.ts';

/** Packages every test can find. */
const TREE = {
  '/r/packages/a/package.json': '{}',
  '/r/packages/skip/package.json': '{}',
  '/r/packages/nomanifest/README.md': '',
  '/r/apps/web/site/package.json': '{}',
  '/r/other/package.json': '{}',
  '/r/test/fixtures/project/package.json': '{}',
};

describe('workspacePackages', () => {
  it('reads pnpm-workspace.yaml globs, exclusions and comments', () => {
    const files = fakeFiles({
      ...TREE,
      '/r/pnpm-workspace.yaml':
        "# the packages\npackages:\n  # libraries\n  - 'packages/*' # all of them\n  - apps/**\n  - '!packages/skip'\n\ncatalog:\n  x: 1\n",
    });
    expect(workspacePackages(files, '/r')).toEqual(['apps/web/site', 'packages/a']);
  });

  it('reads list items that are not indented', () => {
    const files = fakeFiles({
      ...TREE,
      '/r/pnpm-workspace.yaml': 'packages:\n- packages/*\n- other\ncatalog:\n  x: 1\n',
    });
    expect(workspacePackages(files, '/r')).toEqual(['other', 'packages/a', 'packages/skip']);
  });

  it('reads the flow style and skips a glob for a folder that does not exist', () => {
    const files = fakeFiles({
      ...TREE,
      '/r/pnpm-workspace.yaml': 'packages: [\'packages/a\', "missing/*", other] # inline\n',
    });
    expect(workspacePackages(files, '/r')).toEqual(['other', 'packages/a']);
  });

  it('reads npm and yarn workspaces from package.json', () => {
    const list = fakeFiles({ ...TREE, '/r/package.json': '{"workspaces":["packages/*"]}' });
    expect(workspacePackages(list, '/r')).toEqual(['packages/a', 'packages/skip']);
    const object = fakeFiles({
      ...TREE,
      '/r/package.json': '{"workspaces":{"packages":["other"]}}',
    });
    expect(workspacePackages(object, '/r')).toEqual(['other']);
  });

  it('reads uv workspace members and exclusions from pyproject.toml', () => {
    const files = fakeFiles({
      '/r/pyproject.toml':
        '[project]\nname = "x"\n\n[tool.uv.workspace]\nmembers = [\n  "libs/*", # all libraries\n]\nexclude = ["libs/old"]\n\n[tool.ruff]\nline-length = 100\n',
      '/r/libs/core/pyproject.toml': '',
      '/r/libs/old/pyproject.toml': '',
    });
    expect(workspacePackages(files, '/r')).toEqual(['libs/core']);
  });

  it('finds no packages without a workspace definition, so fixtures never get settings', () => {
    const files = fakeFiles({ ...TREE, '/r/package.json': '{}' });
    expect(workspacePackages(files, '/r')).toEqual([]);
  });
});
