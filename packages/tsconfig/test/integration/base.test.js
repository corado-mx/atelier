// @ts-check
// Type-checks the fixture project with the base config: each strict option fails on the file that
// breaks it, and the file that breaks nothing passes.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { globSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('../src/fixtures/project/', import.meta.url));
const tsc = join(
  dirname(createRequire(import.meta.url).resolve('typescript/package.json')),
  'bin/tsc',
);

/** @type {Record<string, string[]>} */
const expected = JSON.parse(readFileSync(join(project, 'expected.json'), 'utf8'));

const run = spawnSync(process.execPath, [tsc, '-p', project, '--pretty', 'false'], {
  cwd: project,
  encoding: 'utf8',
});

/** @type {Record<string, string[]>} */
const actual = {};
for (const match of run.stdout.matchAll(/^(\S+)\(\d+,\d+\): error (TS\d+)/gm)) {
  const [, file = '', code = ''] = match;
  (actual[file] ??= []).push(code);
}

test('tsc exits 2 when a file breaks an option', () => {
  assert.equal(run.status, 2, run.stderr);
});

for (const file of globSync('src/*.ts', { cwd: project }).sort()) {
  const want = expected[file] ?? [];
  test(`${file} ${want.length === 0 ? 'passes' : `fails with ${want.join(', ')}`}`, () => {
    assert.deepEqual(actual[file] ?? [], want);
  });
}
