// @ts-check
// Runs dependency-cruiser on the fixture project with the shared rules: each rule fails on the one
// import that breaks it, and the allowed imports pass.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('../src/fixtures/project/', import.meta.url));
const depcruise = fileURLToPath(
  new URL('../../node_modules/.bin/dependency-cruiser', import.meta.url),
);
const args = ['--config', '.dependency-cruiser.mjs', 'src', 'test'];

/** @type {[rule: string, from: string, to: string][]} */
const expected = JSON.parse(readFileSync(join(project, 'expected.json'), 'utf8'));

const report = spawnSync(depcruise, [...args, '--output-type', 'json'], {
  cwd: project,
  encoding: 'utf8',
});

/** @type {{ summary: { violations: { rule: { name: string }, from: string, to: string }[] } }} */
const cruise = JSON.parse(report.stdout);
const violations = cruise.summary.violations.map(({ rule, from, to }) => [rule.name, from, to]);

for (const [rule, from, to] of expected) {
  test(`${rule} fails on ${from} -> ${to}`, () => {
    assert.ok(
      violations.some((v) => v[0] === rule && v[1] === from && v[2] === to),
      JSON.stringify(violations),
    );
  });
}

test('the allowed imports break no rule', () => {
  assert.deepEqual(
    violations.map((v) => v.join(' ')).sort(),
    expected.map((v) => v.join(' ')).sort(),
  );
});

test('the command line exits non-zero on a violation', () => {
  const run = spawnSync(depcruise, args, { cwd: project, encoding: 'utf8' });
  assert.equal(run.status, expected.length, run.stdout + run.stderr);
});
