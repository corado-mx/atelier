// @ts-check
// Keeps the template equal to what atelier itself runs, in both directions: the same triggers, job
// headers and steps, the same shared files, the same package scripts and the same pnpm settings.
// Only the jobs and steps listed below are atelier's own.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const template = join(root, 'packages/ci-template/src/template');

/** Jobs only atelier runs: the path filter, skill checks, guard, CLI and platform tests, and app lanes. */
const atelierJobs = [
  'changes',
  'skills',
  'guard',
  'atelier',
  'platform',
  'clinic-rust',
  'clinic-web',
];

/** Steps only atelier runs, by job: linting the template itself. */
const atelierSteps = { workflows: ['Lint the CI template'] };

/**
 * Reads a file as text.
 * @param {...string} parts Path parts.
 * @returns {string} The content.
 */
function read(...parts) {
  return readFileSync(join(...parts), 'utf8');
}

/**
 * @typedef {object} Job One job of a workflow, as text.
 * @property {string[]} header Header lines other than `needs`, such as `if`, `permissions` and `environment`.
 * @property {string[]} needs The jobs it needs.
 * @property {string[]} steps Each step's text.
 */

/**
 * Splits a workflow into its head (name, triggers, permissions, concurrency) and its jobs.
 * @param {string} workflow Workflow text.
 * @returns {{ head: string, jobs: Map<string, Job> }} The parts.
 */
function parse(workflow) {
  const at = workflow.indexOf('\njobs:\n');
  /** @type {Map<string, Job>} */
  const jobs = new Map();
  for (const block of workflow.slice(at + '\njobs:\n'.length).split(/^(?= {2}\S+:\n)/m)) {
    const id = block.slice(2, block.indexOf(':'));
    const all = block.split('\n');
    const stepsAt = all.indexOf('    steps:');
    const lines = all.slice(1, stepsAt === -1 ? all.length : stepsAt);
    // Every line after `steps:`, split where a step starts, whether it has a name or not.
    const steps =
      stepsAt === -1
        ? []
        : all
            .slice(stepsAt + 1)
            .join('\n')
            .split(/^(?= {6}- )/m);
    const needsAt = lines.indexOf('    needs:');
    const needs = [];
    if (needsAt !== -1) {
      for (const line of lines.slice(needsAt + 1)) {
        if (!line.startsWith('      - ')) break;
        needs.push(line.slice('      - '.length));
      }
      lines.splice(needsAt, needs.length + 1);
    }
    jobs.set(id, {
      header: lines,
      needs,
      steps: steps.map((step) => step.trimEnd()).filter((step) => step !== ''),
    });
  }
  return { head: workflow.slice(0, at), jobs };
}

/**
 * Reads the settings of a pnpm-workspace.yaml: its top-level `key: value` lines.
 * @param {string} text The file.
 * @returns {string[]} The lines, sorted.
 */
function settings(text) {
  return text
    .split('\n')
    .filter((line) => /^[a-zA-Z]+: \S/.test(line))
    .sort();
}

const ours = parse(read(root, '.github/workflows/ci.yml'));
const theirs = parse(read(template, '.github/workflows/ci.yml'));

test('the template holds exactly the expected files', () => {
  const files = readdirSync(template, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(template, join(entry.parentPath, entry.name)).split('\\').join('/'))
    .sort();
  assert.deepEqual(files, [
    '.dependency-cruiser.mjs',
    '.github/actions/setup/action.yml',
    '.github/scripts/check-gate.mjs',
    '.github/workflows/ci.yml',
    '.github/zizmor.yml',
    '.prettierignore',
    '.prettierrc.json',
    'eslint.config.js',
    'knip.config.js',
    'pnpm-workspace.yaml',
    'tsconfig.json',
  ]);
});

for (const file of ['actions/setup/action.yml', 'scripts/check-gate.mjs', 'zizmor.yml']) {
  test(`.github/${file} is the same file atelier runs`, () => {
    assert.equal(read(template, '.github', file), read(root, '.github', file));
  });
}

test('the shipped workflow checker is the github-actions skill script', () => {
  assert.equal(
    read(root, 'packages/ci-template/src/check-workflows.mjs'),
    read(root, 'skills/github-actions/scripts/check-workflows.mjs'),
  );
});

test('both workflows have the same triggers, permissions and concurrency', () => {
  assert.equal(theirs.head, ours.head);
});

test('both workflows have the same jobs, apart from atelier-only ones', () => {
  const mine = [...ours.jobs.keys()].filter((id) => !atelierJobs.includes(id));
  assert.deepEqual(mine, [...theirs.jobs.keys()]);
});

for (const [id, job] of theirs.jobs) {
  test(`job ${id}: same header, needs and steps in both workflows`, () => {
    const mine = ours.jobs.get(id);
    assert.ok(mine, `atelier has no job ${id}`);
    assert.deepEqual(job.header, mine.header);
    assert.deepEqual(
      mine.needs.filter((need) => !atelierJobs.includes(need)),
      job.needs,
    );
    const extra = Object.entries(atelierSteps).find(([job]) => job === id)?.[1] ?? [];
    const steps = mine.steps.filter(
      (step) => !extra.some((name) => step.startsWith(`      - name: ${name}\n`)),
    );
    assert.deepEqual(steps, job.steps);
  });
}

test("the template's package scripts are atelier's own", () => {
  /** @type {Record<string, string>} */
  const scripts = JSON.parse(read(root, 'packages/ci-template/src/package-scripts.json'));
  const mine = JSON.parse(read(root, 'package.json')).scripts;
  for (const [name, command] of Object.entries(scripts)) assert.equal(mine[name], command, name);
});

test("the template's pnpm settings equal atelier's, both ways", () => {
  assert.deepEqual(
    settings(read(template, 'pnpm-workspace.yaml')),
    settings(read(root, 'pnpm-workspace.yaml')),
  );
});
