// @ts-check
// Lints the fixture project with each config: every rule fails on the file that breaks it, and the
// files that break nothing pass.
import { ESLint } from 'eslint';
import { test } from 'node:test';
import { base } from '../../src/base.js';
import { reactQuery } from '../../src/react-query.js';
import {
  assertFindings,
  expectedFindings,
  findingsOf,
  fixtureFiles,
  fixtureProject,
} from '../src/lint-fixtures.js';

const configs = /** @type {const} */ ([
  ['base', base],
  ['reactQuery', reactQuery],
]);

for (const [name, config] of configs) {
  const eslint = new ESLint({
    cwd: fixtureProject,
    overrideConfigFile: true,
    overrideConfig: config,
  });
  const actual = findingsOf(await eslint.lintFiles(['.']), fixtureProject);
  const expected = expectedFindings(name);

  for (const file of fixtureFiles()) {
    const want = expected[file] ?? [];
    const rules = [...new Set(want.map(([, ruleId]) => ruleId ?? 'unused disable'))].join(', ');
    test(`${name}: ${file} ${want.length === 0 ? 'passes' : `fails on ${rules}`}`, () => {
      assertFindings(actual[file] ?? [], want);
    });
  }

  test(`${name}: every expected file exists`, () => {
    const files = new Set(fixtureFiles());
    for (const file of Object.keys(expected)) {
      if (!files.has(file)) throw new Error(`${file} is in expected.json but not in the project`);
    }
  });
}
