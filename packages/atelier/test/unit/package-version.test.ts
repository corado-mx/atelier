import { describe, expect, it } from 'vitest';
import { packageVersion } from '../../src/cli/package-version.ts';
import { fakeFiles } from '../src/fakes/files.ts';

describe('packageVersion', () => {
  it('reads the version, pre-release tags included', () => {
    expect(
      packageVersion(fakeFiles({ '/p/package.json': '{"version":"0.2.0-next.0"}' }), '/p'),
    ).toBe('0.2.0-next.0');
  });

  it.each([
    [{}, 'is missing'],
    [{ '/p/package.json': '{' }, 'not valid JSON'],
    [{ '/p/package.json': '{"version":"latest"}' }, 'no valid version'],
  ])('throws a clear error for %j', (files, message) => {
    expect(() => packageVersion(fakeFiles(files), '/p')).toThrow(message);
  });
});
