import { spawnSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

const PACKAGE = join(import.meta.dirname, '..', '..');

test('build:check passes on the committed files and fails on a stray registration file', () => {
  const run = () =>
    spawnSync(process.execPath, ['scripts/build.ts', '--check'], {
      cwd: PACKAGE,
      encoding: 'utf8',
    });
  expect(run().status).toBe(0);
  const stray = join(PACKAGE, 'registrations', 'stray.hooks.json');
  writeFileSync(stray, '{}\n');
  try {
    const out = run();
    expect(out.status).toBe(1);
    expect(out.stderr).toContain('stray.hooks.json is not a registration the build writes');
  } finally {
    rmSync(stray, { force: true });
  }
});
