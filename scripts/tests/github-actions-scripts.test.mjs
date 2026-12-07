import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';

import {
  checkDocument,
  checkFiles,
  findFiles,
  parseYaml,
  splitComment,
} from '../../skills/github-actions/scripts/check-workflows.mjs';

const script = fileURLToPath(
  new URL('../../skills/github-actions/scripts/check-workflows.mjs', import.meta.url),
);
const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'github-actions-scripts-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const SHA = '3d3c42e5aac5ba805825da76410c181273ba90b1';
const HASH = '8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8';
const OPTIONS = { owners: ['actions', 'github', 'corado-mx'], gate: 'check' };

/** A workflow that follows every rule. */
const GOOD = `name: CI
on:
  pull_request: {}
  push:
    branches: [main]
permissions: {}
jobs:
  test:
    runs-on: ubuntu-latest
    permissions:
      contents: read
    steps:
      - uses: actions/checkout@${SHA} # v7.0.1
        with:
          persist-credentials: false
      - name: Install tool
        env:
          TOOL_VERSION: v1.2.3
          TOOL_SHA256: ${HASH}
        run: |
          curl -fsSL "https://example.test/tool-\${TOOL_VERSION}.tgz" -o tool.tgz
          echo "\${TOOL_SHA256}  tool.tgz" | sha256sum -c -
  scan:
    runs-on: ubuntu-latest
    steps:
      - run: gitleaks git --log-opts="HEAD"
  deploy:
    runs-on: ubuntu-latest
    environment: production
    container:
      image: node:26.14.0-bookworm@sha256:${HASH}
    steps:
      - run: ./deploy.sh
        env:
          TOKEN: \${{ secrets.DEPLOY_TOKEN }}
  check:
    if: \${{ !cancelled() }}
    needs:
      - test
      - scan
      - deploy
    runs-on: ubuntu-latest
    steps:
      - run: echo ok
`;

/**
 * Checks workflow text and returns the failure codes.
 * @param {string} text Workflow text.
 * @returns {string[]} Sorted failure codes.
 */
function codes(text) {
  return checkDocument('w.yml', parseYaml(text), OPTIONS)
    .map((f) => f.code)
    .sort();
}

/**
 * Writes files into a new folder and returns its path.
 * @param {Record<string, string>} files Relative path to text.
 * @returns {string} The folder.
 */
function folder(files) {
  const root = mkdtempSync(join(dir, 'repo-'));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

describe('parseYaml', () => {
  it('reads block maps, sequences, block scalars, flow values and comments', () => {
    const root = parseYaml(GOOD);
    assert.equal(root?.kind, 'map');
    const jobs = root?.kind === 'map' ? root.entries.get('jobs')?.value : undefined;
    assert.equal(jobs?.kind, 'map');
    if (jobs?.kind !== 'map') return;
    assert.deepEqual([...jobs.entries.keys()], ['test', 'scan', 'deploy', 'check']);
    const steps = jobs.entries.get('test')?.value;
    const first = steps?.kind === 'map' ? steps.entries.get('steps')?.value : undefined;
    assert.equal(first?.kind, 'seq');
    if (first?.kind !== 'seq') return;
    const uses =
      first.items[0]?.kind === 'map' ? first.items[0].entries.get('uses')?.value : undefined;
    assert.deepEqual(uses?.kind === 'scalar' && [uses.value, uses.comment], [
      `actions/checkout@${SHA}`,
      'v7.0.1',
    ]);
    const run =
      first.items[1]?.kind === 'map' ? first.items[1].entries.get('run')?.value : undefined;
    assert.match(run?.kind === 'scalar' ? (run.value ?? '') : '', /^curl[^\n]*\necho/);
  });

  it('keeps # inside quotes and words', () => {
    assert.deepEqual(splitComment(`'a # b' # c`), { value: `'a # b'`, comment: 'c' });
    assert.deepEqual(splitComment('a#b'), { value: 'a#b', comment: '' });
  });
});

describe('checkDocument', () => {
  it('passes a workflow that follows every rule', () => {
    assert.deepEqual(codes(GOOD), []);
  });

  it('fails a third-party action, a tag pin and a SHA without a version comment', () => {
    const text = GOOD.replace(
      `      - name: Install tool`,
      `      - uses: pnpm/action-setup@v4\n      - uses: actions/setup-node@v7\n      - uses: actions/cache@${SHA}\n      - name: Install tool`,
    );
    assert.deepEqual(codes(text), [
      'uses-owner',
      'uses-unpinned',
      'uses-unpinned',
      'uses-version-comment',
    ]);
  });

  it('fails a reusable workflow called by tag', () => {
    const text = GOOD.replace(
      '  check:\n',
      '  shared:\n    uses: corado-mx/ci/.github/workflows/lint.yml@v1\n  check:\n',
    );
    assert.deepEqual(codes(text), ['gate-needs', 'uses-unpinned']);
  });

  it('fails missing or non-empty top-level permissions and write-all jobs', () => {
    assert.deepEqual(codes(GOOD.replace('permissions: {}\n', '')), ['permissions-missing']);
    assert.deepEqual(codes(GOOD.replace('permissions: {}\n', 'permissions:\n  contents: read\n')), [
      'permissions-not-empty',
    ]);
    assert.deepEqual(
      codes(
        GOOD.replace('    permissions:\n      contents: read\n', '    permissions: write-all\n'),
      ),
      ['permissions-broad'],
    );
  });

  it('fails a checkout that keeps its credentials', () => {
    assert.deepEqual(
      codes(GOOD.replace('          persist-credentials: false\n', '          fetch-depth: 0\n')),
      ['checkout-credentials'],
    );
  });

  it('fails a download with no checksum check, and one piped to a shell', () => {
    assert.deepEqual(codes(GOOD.replace(/ {10}echo "\$\{TOOL_SHA256\}[^\n]*\n/, '')), [
      'download-unverified',
    ]);
    assert.deepEqual(codes(GOOD.replace('-o tool.tgz', '| tar -xz')), []);
    assert.deepEqual(
      codes(
        GOOD.replace(/ {10}echo "\$\{TOOL_SHA256\}[^\n]*\n/, '').replace(
          '-o tool.tgz',
          '| tar -xz',
        ),
      ),
      ['download-unverified'],
    );
    assert.deepEqual(codes(GOOD.replace('-o tool.tgz', '| sudo bash')), ['pipe-to-shell']);
  });

  it('fails a gate without !cancelled(), with always(), or missing a job', () => {
    assert.deepEqual(codes(GOOD.replace('    if: ${{ !cancelled() }}\n', '')), [
      'gate-not-cancelled',
    ]);
    assert.deepEqual(codes(GOOD.replace('!cancelled()', 'always()')), ['gate-not-cancelled']);
    assert.deepEqual(codes(GOOD.replace('      - deploy\n', '')), ['gate-needs']);
    assert.deepEqual(codes(GOOD.replace(/ {2}check:[\s\S]*$/, '')), ['gate-missing']);
  });

  it('does not ask for a gate in a single-job or push-only workflow', () => {
    const single = GOOD.replace(/ {2}scan:[\s\S]*$/, '');
    assert.deepEqual(codes(single), []);
    const pushOnly = GOOD.replace('  pull_request: {}\n', '').replace(/ {2}check:[\s\S]*$/, '');
    assert.deepEqual(codes(pushOnly), []);
  });

  it('fails a secret read outside an environment, but allows GITHUB_TOKEN', () => {
    assert.deepEqual(codes(GOOD.replace('    environment: production\n', '')), [
      'secrets-outside-env',
    ]);
    const token = GOOD.replace(
      '      - run: gitleaks',
      '      - env:\n          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}\n        run: gitleaks',
    );
    assert.deepEqual(codes(token), []);
    const top = GOOD.replace(
      'permissions: {}\n',
      'permissions: {}\nenv:\n  KEY: ${{ secrets.KEY }}\n',
    );
    assert.deepEqual(codes(top), ['secrets-outside-env']);
  });

  it('fails an image without a digest or with a digest but no tag', () => {
    assert.deepEqual(codes(GOOD.replace(`@sha256:${HASH}`, '')), ['image-unpinned']);
    assert.deepEqual(codes(GOOD.replace('node:26.14.0-bookworm@', 'node@')), ['image-no-tag']);
  });

  it('fails gitleaks that scans every ref', () => {
    assert.deepEqual(codes(GOOD.replace(' --log-opts="HEAD"', '')), ['gitleaks-scope']);
  });

  it('checks the steps of a composite action', () => {
    const action = `name: Setup\nruns:\n  using: composite\n  steps:\n    - uses: pnpm/action-setup@v4\n    - shell: bash\n      run: curl -fsSL https://example.test/x -o x\n`;
    assert.deepEqual(
      checkDocument('action.yml', parseYaml(action), OPTIONS)
        .map((f) => f.code)
        .sort(),
      ['download-unverified', 'uses-owner', 'uses-unpinned'],
    );
  });

  it('names a file that is neither a workflow nor an action', () => {
    assert.deepEqual(
      checkDocument('x.yml', parseYaml('a: 1\n'), OPTIONS).map((f) => f.code),
      ['parse-error'],
    );
  });
});

describe('findFiles and the command line', () => {
  it('finds workflows and actions, not other YAML', () => {
    const root = folder({
      '.github/workflows/ci.yml': GOOD,
      '.github/actions/setup/action.yml': 'runs:\n  using: composite\n  steps: []\n',
      '.github/dependabot.yml': 'version: 2\n',
    });
    assert.deepEqual(
      findFiles(join(root, '.github')).map((f) => f.slice(root.length + 1)),
      ['.github/actions/setup/action.yml', '.github/workflows/ci.yml'],
    );
  });

  it('passes on atelier’s own workflows and actions', () => {
    const files = findFiles(join(repoRoot, '.github'));
    assert.ok(files.length >= 4);
    assert.deepEqual(checkFiles(files, OPTIONS), []);
  });

  it('prints JSON and exits 1 on a failure, 2 on a missing path', () => {
    const root = folder({ '.github/workflows/ci.yml': GOOD.replace('permissions: {}\n', '') });
    const run = spawnSync(process.execPath, [script, join(root, '.github'), '--json'], {
      encoding: 'utf8',
    });
    assert.equal(run.status, 1);
    const out = JSON.parse(run.stdout);
    assert.equal(out.ok, false);
    assert.deepEqual(
      out.failures.map((/** @type {{ code: string }} */ f) => f.code),
      ['permissions-missing'],
    );
    const missing = spawnSync(process.execPath, [script, join(root, 'nope')], { encoding: 'utf8' });
    assert.equal(missing.status, 2);
  });

  it('allows an extra owner with --allow-owner', () => {
    const root = folder({
      '.github/workflows/ci.yml': GOOD.replace(
        '      - name: Install tool',
        `      - uses: acme/tool@${SHA} # v1.0.0\n      - name: Install tool`,
      ),
    });
    const args = [script, join(root, '.github')];
    assert.equal(spawnSync(process.execPath, args).status, 1);
    assert.equal(spawnSync(process.execPath, [...args, '--allow-owner', 'acme']).status, 0);
  });
});
