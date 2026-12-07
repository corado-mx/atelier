import { describe, expect, it } from 'vitest';
import { detectRepoType } from '../../src/kit/repo-type.ts';
import { fakeFiles } from '../src/fakes/files.ts';

describe('detectRepoType', () => {
  it.each([
    [{ '/r/package.json': '{}', '/r/infra/main.tf': '' }, 'platform'],
    [{ '/r/main.tf': '' }, 'ops'],
    [{ '/r/infra/envs/prod/main.tf': '' }, 'ops'],
    [{ '/r/infra/.terraform/x.tf': '' }, null],
    [{ '/r/pyproject.toml': '' }, 'app-python'],
    [{ '/r/package.json': '{}', '/r/pyproject.toml': '' }, 'app-ts'],
    [{ '/r/README.md': '' }, null],
  ])('detects %j as %s', (files, expected) => {
    expect(detectRepoType(fakeFiles(files), '/r')).toBe(expected);
  });
});
