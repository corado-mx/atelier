import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';

import {
  RULES,
  checkApp,
  checkLhci,
  checkPreview,
  checkSpecTags,
  checkStoryLevels,
  checkWaits,
  checkWorkflow,
} from '../../skills/ui-testing/scripts/check-ui-tests.mjs';

const script = fileURLToPath(
  new URL('../../skills/ui-testing/scripts/check-ui-tests.mjs', import.meta.url),
);
const dir = mkdtempSync(join(tmpdir(), 'ui-testing-scripts-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const TODAY = '2026-12-07';
const PKG = {
  scripts: { 'test:e2e': 'playwright test --project=chromium', test: 'vitest run' },
  playwright: '1.65.2',
};
const codesOf = (failures) => failures.map((f) => f.code);

/** A spec where every test has exactly one lane tag. */
const GOOD_SPEC = `
test.describe('projects', { tag: '@regression' }, () => {
  test('lists the projects', async ({ page }) => {
    await expect(page.getByRole('row')).toHaveCount(2);
  });
  test.skip(({ browserName }) => browserName === 'webkit', 'no clipboard in WebKit');
  test.step('not a test', async () => {});
});
test('archives a project @smoke', async ({ page }) => {});
test(\`opens it's settings\`, { tag: ['@probe', '@slow'] }, async () => {});
`;

/** A CI workflow that runs Playwright in the pinned image. */
const GOOD_CI = `name: CI
on:
  pull_request: {}
permissions: {}
jobs:
  e2e:
    runs-on: ubuntu-latest
    container:
      image: mcr.microsoft.com/playwright:v1.65.2-noble@sha256:${'a'.repeat(64)}
      options: --ipc=host --init
    steps:
      - name: End to end
        run: pnpm test:e2e
  unit:
    runs-on: ubuntu-latest
    steps:
      - name: Unit
        run: pnpm test
`;

/** A workflow that updates baselines only when a person starts it. */
const GOOD_UPDATE = `name: Update screenshots
on:
  workflow_dispatch: {}
jobs:
  update:
    runs-on: ubuntu-latest
    container: mcr.microsoft.com/playwright:v1.65.2-noble
    steps:
      - name: Update
        run: pnpm playwright test --update-snapshots=changed
`;

const GOOD_LHCI = `module.exports = {
  ci: {
    assert: { assertions: { 'categories:performance': ['error', { minScore: 0.9 }] } },
    upload: { target: 'filesystem', outputDir: './lhci-report' },
  },
};`;

describe('check-ui-tests rules', () => {
  it('passes good specs, waits, previews, stories, Lighthouse configs and workflows', () => {
    assert.deepEqual(codesOf(checkSpecTags('e2e/a.spec.ts', GOOD_SPEC)), []);
    assert.deepEqual(
      codesOf(checkWaits('e2e/a.spec.ts', "await expect(page.getByText('Saved')).toBeVisible();")),
      [],
    );
    assert.deepEqual(
      codesOf(
        checkPreview(
          '.storybook/preview.ts',
          "export default { parameters: { a11y: { test: 'error' } } };",
        ),
      ),
      [],
    );
    assert.deepEqual(
      codesOf(
        checkStoryLevels(
          'a.stories.tsx',
          "// a11y-off: shows the broken pattern on purpose\nexport const Broken = { parameters: { a11y: { test: 'off' } } };\n// a11y-todo: COR-77 until 2027-01-31\nexport const Dense = { parameters: { a11y: { test: 'todo' } } };",
          TODAY,
        ),
      ),
      [],
    );
    assert.deepEqual(codesOf(checkLhci('lighthouserc.cjs', GOOD_LHCI)), []);
    assert.deepEqual(
      codesOf(checkLhci('lighthouserc.yml', 'ci:\n  upload:\n    target: filesystem # private\n')),
      [],
    );
    assert.deepEqual(codesOf(checkWorkflow('ci.yml', GOOD_CI, PKG)), []);
    assert.deepEqual(codesOf(checkWorkflow('update.yml', GOOD_UPDATE, PKG)), []);
  });

  /** One bad case per rule: [code, check]. */
  const BAD = [
    ['spec-tag', () => checkSpecTags('e2e/a.spec.ts', "test('lists', async () => {});")],
    [
      'spec-tag',
      () => checkSpecTags('e2e/a.spec.ts', "test('lists @smoke @regression', async () => {});"),
    ],
    [
      'spec-tag',
      () =>
        checkSpecTags(
          'e2e/a.spec.ts',
          "test.describe('x @regression', () => { test('y', { tag: '@smoke' }, async () => {}); });",
        ),
    ],
    [
      'wait-networkidle',
      () => checkWaits('e2e/a.spec.ts', "await page.waitForLoadState('networkidle');"),
    ],
    [
      'wait-networkidle',
      () => checkWaits('e2e/a.spec.ts', "await page.goto('/', { waitUntil: 'networkidle' });"),
    ],
    ['wait-timeout', () => checkWaits('e2e/a.spec.ts', 'await page.waitForTimeout(500);')],
    [
      'a11y-level',
      () =>
        checkPreview('preview.ts', "export default { parameters: { a11y: { test: 'todo' } } };"),
    ],
    ['a11y-level', () => checkPreview('preview.ts', 'export default { parameters: {} };')],
    [
      'a11y-off-reason',
      () =>
        checkStoryLevels(
          'a.stories.tsx',
          "export const Broken = { parameters: { a11y: { test: 'off' } } };",
          TODAY,
        ),
    ],
    [
      'a11y-todo',
      () =>
        checkStoryLevels(
          'a.stories.tsx',
          "export const Dense = { parameters: { a11y: { test: 'todo' } } };",
          TODAY,
        ),
    ],
    [
      'a11y-todo',
      () =>
        checkStoryLevels(
          'a.stories.tsx',
          "// a11y-todo: COR-77 until 2026-12-01\nexport const Dense = { parameters: { a11y: { test: 'todo' } } };",
          TODAY,
        ),
    ],
    [
      'lhci-public',
      () =>
        checkLhci(
          'lighthouserc.cjs',
          "module.exports = { ci: { upload: { target: 'temporary-public-storage' } } };",
        ),
    ],
    [
      'lhci-public',
      () => checkLhci('lighthouserc.json', '{ "ci": { "collect": { "numberOfRuns": 3 } } }'),
    ],
    [
      'lhci-public',
      () =>
        checkWorkflow(
          'ci.yml',
          'jobs:\n  lh:\n    steps:\n      - run: npx lhci autorun --upload.target=temporary-public-storage\n',
          PKG,
        ),
    ],
    ['lhci-warn', () => checkLhci('lighthouserc.cjs', GOOD_LHCI.replace("['error'", "['warn'"))],
    [
      'playwright-container',
      () => checkWorkflow('ci.yml', GOOD_CI.replace(/ {4}container:\n.*\n.*\n/, ''), PKG),
    ],
    [
      'playwright-container',
      () =>
        checkWorkflow(
          'ci.yml',
          GOOD_CI.replace('run: pnpm test\n', 'run: pnpm exec playwright test --project=firefox\n'),
          PKG,
        ),
    ],
    [
      'playwright-container',
      () =>
        checkWorkflow(
          'ci.yml',
          GOOD_CI.replace('mcr.microsoft.com/playwright:v1.65.2-noble', 'node:26-bookworm'),
          PKG,
        ),
    ],
    [
      'playwright-image-version',
      () => checkWorkflow('ci.yml', GOOD_CI.replace('v1.65.2', 'v1.64.0'), PKG),
    ],
    [
      'baseline-update',
      () =>
        checkWorkflow(
          'update.yml',
          GOOD_UPDATE.replace(
            'workflow_dispatch: {}',
            'workflow_dispatch: {}\n  push:\n    branches: [main]',
          ),
          PKG,
        ),
    ],
    [
      'baseline-update',
      () =>
        checkWorkflow(
          'update.yml',
          GOOD_UPDATE.replace(
            'on:\n  workflow_dispatch: {}',
            'on: [pull_request, workflow_dispatch]',
          ),
          PKG,
        ),
    ],
  ];
  for (const [code, check] of BAD) {
    it(`fails ${code}: ${check.toString().slice(6, 80)}`, () => {
      assert.deepEqual(codesOf(check()), [code]);
    });
  }

  it('has a test for every rule code', () => {
    const tested = new Set([...BAD.map(([code]) => code), 'no-files']);
    assert.deepEqual([...tested].sort(), Object.keys(RULES).sort());
  });

  it('ignores the words inside comments', () => {
    assert.deepEqual(
      codesOf(checkWaits('a.spec.ts', '// never use networkidle or waitForTimeout(1)\n')),
      [],
    );
  });
});

describe('check-ui-tests app', () => {
  /**
   * Writes a file under the temp folder.
   * @param {string} path Relative path.
   * @param {string} text Contents.
   */
  const write = (path, text) => {
    const full = join(dir, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
  };
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });

  write(
    'good/package.json',
    JSON.stringify({ scripts: PKG.scripts, devDependencies: { '@playwright/test': '1.65.2' } }),
  );
  write(
    'good/.storybook/preview.ts',
    "export default { parameters: { a11y: { test: 'error' } } };",
  );
  write('good/src/row.stories.tsx', 'export const Default = {};');
  write('good/test/e2e/projects.spec.ts', GOOD_SPEC);
  write(
    'good/test/src/helpers.ts',
    'export const ready = (page) => page.getByRole("main").waitFor();',
  );
  write('good/lighthouserc.cjs', GOOD_LHCI);
  write('good/.github/workflows/ci.yml', GOOD_CI);
  write('good/.github/workflows/update.yml', GOOD_UPDATE);

  it('exits 0 on a good app and prints JSON', () => {
    const result = run(join(dir, 'good'), '--today', TODAY, '--json');
    assert.equal(result.status, 0, result.stdout);
    const report = JSON.parse(result.stdout);
    assert.equal(report.ok, true);
    assert.equal(report.files.length, 7);
  });

  it('fails when stories exist and no preview sets the level', () => {
    write('nopreview/src/row.stories.tsx', 'export const Default = {};');
    assert.deepEqual(codesOf(checkApp(join(dir, 'nopreview'), TODAY).failures), ['a11y-level']);
  });

  it('reads helpers under test/ for waits, and specs outside e2e/ for waits only', () => {
    write('helpers/test/src/wait.ts', 'export const settle = (page) => page.waitForTimeout(100);');
    write('helpers/test/functional/stories.spec.ts', "test('story', async () => {});");
    assert.deepEqual(codesOf(checkApp(join(dir, 'helpers'), TODAY).failures), ['wait-timeout']);
  });

  it('exits 1 with no-files on an empty folder and 2 on bad usage', () => {
    mkdirSync(join(dir, 'empty'), { recursive: true });
    const empty = run(join(dir, 'empty'));
    assert.equal(empty.status, 1);
    assert.match(empty.stdout, /no-files/);
    assert.equal(run(join(dir, 'missing')).status, 2);
    assert.equal(run(join(dir, 'good'), '--today', 'soon').status, 2);
    assert.equal(run(join(dir, 'good'), join(dir, 'good')).status, 2);
  });
});
