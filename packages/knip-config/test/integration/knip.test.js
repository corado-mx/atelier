// @ts-check
// Runs knip on the fixture project with the shared options, in default and production mode: an
// unused file, dependency and export each fail the run, and the used code passes. A file only tests
// use passes the default run and fails the production run.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('../src/fixtures/project/', import.meta.url));
const knip = fileURLToPath(new URL('../../node_modules/.bin/knip', import.meta.url));

/** @type {Record<'default' | 'production', { files: string[], dependencies: string[], exports: string[] }>} */
const table = JSON.parse(readFileSync(join(project, 'expected.json'), 'utf8'));

/**
 * @typedef {object} KnipIssue One file's findings in knip's JSON report.
 * @property {string} file The file, relative to the project.
 * @property {{ name: string }[]} files Unused files.
 * @property {{ name: string }[]} dependencies Unused dependencies.
 * @property {{ name: string }[]} exports Unused exports.
 */

for (const mode of /** @type {const} */ (['default', 'production'])) {
  const expected = table[mode];
  const flags = mode === 'production' ? ['--production'] : [];
  const run = spawnSync(knip, [...flags, '--reporter', 'json'], { cwd: project, encoding: 'utf8' });
  /** @type {{ issues: KnipIssue[] }} */
  const report = JSON.parse(run.stdout);
  const issues = report.issues;

  test(`${mode}: knip exits 1 on unused code`, () => {
    assert.equal(run.status, 1, run.stderr);
  });

  test(`${mode}: an unused file fails${mode === 'production' ? ', and so does a file only tests use' : ''}`, () => {
    assert.deepEqual(issues.flatMap((i) => i.files.map((f) => f.name)).sort(), expected.files);
  });

  test(`${mode}: an unused dependency fails`, () => {
    const names = issues.flatMap((i) => i.dependencies.map((d) => d.name)).sort();
    assert.deepEqual(names, expected.dependencies);
  });

  test(`${mode}: an export used only in its own file fails, and used exports pass`, () => {
    const names = issues.flatMap((i) => i.exports.map((e) => `${i.file}:${e.name}`)).sort();
    assert.deepEqual(names, expected.exports);
  });
}
