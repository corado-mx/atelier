// @ts-check
// Keeps the template equal to what atelier itself runs: the same CI steps, the same shared files,
// the same package scripts and the same strict pnpm settings.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const template = join(root, 'packages/ci-template/src/template');

/**
 * Reads a file as text.
 * @param {...string} parts Path parts.
 * @returns {string} The content.
 */
function read(...parts) {
  return readFileSync(join(...parts), 'utf8');
}

/**
 * Splits a workflow into its jobs, and each job into its steps.
 * @param {string} workflow Workflow text.
 * @returns {Map<string, string[]>} Step texts by job id.
 */
function stepsByJob(workflow) {
  const jobs = workflow.slice(workflow.indexOf('\njobs:\n') + '\njobs:\n'.length);
  /** @type {Map<string, string[]>} */
  const result = new Map();
  for (const block of jobs.split(/^(?= {2}\S+:\n)/m)) {
    const id = block.slice(2, block.indexOf(':'));
    const steps = block.split('\n      - name: ').slice(1);
    result.set(
      id,
      steps.map((step) => step.trimEnd()),
    );
  }
  return result;
}

for (const file of ['actions/setup/action.yml', 'scripts/check-gate.mjs', 'zizmor.yml']) {
  test(`.github/${file} is the same file atelier runs`, () => {
    assert.equal(read(template, '.github', file), read(root, '.github', file));
  });
}

test("every template CI step runs, word for word, in the same job of atelier's CI", () => {
  const ours = stepsByJob(read(root, '.github/workflows/ci.yml'));
  for (const [job, steps] of stepsByJob(read(template, '.github/workflows/ci.yml'))) {
    for (const step of steps) {
      assert.ok(
        ours.get(job)?.includes(step),
        `job ${job} lacks the step "${step.split('\n')[0]}"`,
      );
    }
  }
});

test("the template's package scripts are atelier's own", () => {
  /** @type {Record<string, string>} */
  const scripts = JSON.parse(read(root, 'packages/ci-template/src/package-scripts.json'));
  const ours = JSON.parse(read(root, 'package.json')).scripts;
  for (const [name, command] of Object.entries(scripts)) assert.equal(ours[name], command, name);
});

test("the template's pnpm settings are atelier's own", () => {
  const ours = read(root, 'pnpm-workspace.yaml').split('\n');
  for (const line of read(template, 'pnpm-workspace.yaml').trim().split('\n')) {
    assert.ok(ours.includes(line), line);
  }
});
