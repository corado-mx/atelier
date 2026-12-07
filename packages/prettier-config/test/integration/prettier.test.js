// @ts-check
// Checks the fixtures with the shared options: each option fails on the file that breaks it, and
// the formatted file passes.
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as prettier from 'prettier';

const fixtures = fileURLToPath(new URL('../src/fixtures/', import.meta.url));

/** @type {import('prettier').Options} */
const options = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../src/prettier.json', import.meta.url)), 'utf8'),
);

for (const file of globSync('*.ts', { cwd: fixtures }).sort()) {
  const bad = file.endsWith('.bad.ts');
  test(`${file} ${bad ? 'fails' : 'passes'} the format check`, async () => {
    const filepath = join(fixtures, file);
    const formatted = await prettier.check(readFileSync(filepath, 'utf8'), {
      ...options,
      filepath,
    });
    assert.equal(formatted, !bad);
  });
}
