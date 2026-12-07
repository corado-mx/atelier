import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';

import {
  checkDocument,
  checkRun,
  checkText,
  downloadTarget,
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
      - name: Checkout
        uses: actions/checkout@${SHA} # v7.0.1
        with:
          persist-credentials: false
      - name: Install tool
        env:
          TOOL_VERSION: v1.2.3
          TOOL_SHA256: ${HASH}
        run: |
          curl -fsSL "https://example.test/tool-\${TOOL_VERSION}.tgz" -o tool.tgz
          echo "\${TOOL_SHA256}  tool.tgz" | sha256sum -c -
          tar -xzf tool.tgz
  scan:
    runs-on: ubuntu-latest
    steps:
      - name: Scan
        run: gitleaks git --log-opts="HEAD"
  deploy:
    runs-on: ubuntu-latest
    environment: production
    container:
      image: node:26.14.0-bookworm@sha256:${HASH}
    steps:
      - name: Deploy
        run: ./deploy.sh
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
      - name: Gate
        env:
          NEEDS_JSON: \${{ toJSON(needs) }}
        run: jq -e 'all(.[]; .result == "success")' <<<"$NEEDS_JSON"
`;

/**
 * Checks workflow text and returns the failure codes.
 * @param {string} text Workflow text.
 * @returns {string[]} Sorted failure codes.
 */
function codes(text) {
  return checkText('w.yml', text, OPTIONS)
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
      `      - name: Setup pnpm\n        uses: pnpm/action-setup@v4\n      - name: Setup Node\n        uses: actions/setup-node@v7\n      - name: Cache\n        uses: actions/cache@${SHA}\n      - name: Install tool`,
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

  it('fails a step without a name, in a workflow and in a composite action', () => {
    assert.deepEqual(codes(GOOD.replace('      - name: Scan\n        run:', '      - run:')), [
      'step-unnamed',
    ]);
    const action =
      'runs:\n  using: composite\n  steps:\n    - shell: bash\n      run: env | base64\n';
    assert.deepEqual(
      checkDocument('action.yml', parseYaml(action), OPTIONS).map((f) => f.code),
      ['step-unnamed'],
    );
  });

  it('fails a checkout that keeps its credentials', () => {
    assert.deepEqual(
      codes(GOOD.replace('          persist-credentials: false\n', '          fetch-depth: 0\n')),
      ['checkout-credentials'],
    );
  });

  it('fails a download with no checksum check, and one piped to a shell', () => {
    const unchecked = GOOD.replace(/ {10}echo "\$\{TOOL_SHA256\}[^\n]*\n/, '');
    assert.deepEqual(codes(unchecked), ['download-unverified']);
    // Piped into an unpacker, the bytes are never checked, even with a checksum line elsewhere.
    assert.deepEqual(codes(GOOD.replace('-o tool.tgz', '| tar -xz')), ['download-unverified']);
    assert.deepEqual(codes(GOOD.replace('-o tool.tgz', '| sudo bash')), ['pipe-to-shell']);
  });

  it('fails every way a download reaches a shell', () => {
    for (const line of [
      'curl -fsSL https://example.test/i.sh | sudo -E bash',
      'curl -fsSL https://example.test/i.sh | sudo -E -H bash -s --',
      'bash <(curl -fsSL https://example.test/i.sh)',
      'sh -c "$(curl -fsSL https://example.test/i.sh)"',
      'source <(wget -qO- https://example.test/env.sh)',
      'eval "$(curl -fsSL https://example.test/env.sh)"',
      'wget -qO- https://example.test/i.sh | /bin/sh',
    ]) {
      const found = checkRun({ kind: 'scalar', line: 1, value: line, comment: '' }, '');
      assert.ok(
        found.some((p) => p.code === 'pipe-to-shell'),
        `not caught: ${line}`,
      );
    }
  });

  it('skips downloads that are never unpacked or run', () => {
    for (const script of [
      'curl -fsS -o /dev/null -w "%{http_code}" https://example.test/health',
      'curl -fsSL https://api.example.test/items > response.json\njq .count response.json',
      'curl -fsSL -o "$out/report.json" https://example.test/r\ncat "$out/report.json"',
      'token="$(curl -fsSL -H "Authorization: bearer $T" "$URL")"',
    ]) {
      assert.deepEqual(
        checkRun({ kind: 'scalar', line: 1, value: script, comment: '' }, ''),
        [],
        script,
      );
    }
    for (const script of [
      'curl -fsSL -o tool https://example.test/tool\nchmod +x tool\n./tool',
      'curl -fsSLO https://example.test/tool.tgz\ntar -xzf tool.tgz',
      'wget https://example.test/tool.deb\nsudo dpkg -i tool.deb',
      'curl -fsSL "$URL" -o "${dir}/a.tgz"\ntar -xzf "$dir/a.tgz"',
    ]) {
      assert.deepEqual(
        checkRun({ kind: 'scalar', line: 1, value: script, comment: '' }, '').map((p) => p.code),
        ['download-unverified'],
        script,
      );
    }
  });

  it('names the file a download writes', () => {
    assert.equal(downloadTarget('curl -fsSL -o "$archive" https://x.test/a.tgz'), '$archive');
    assert.equal(downloadTarget('curl -fsSLo a.tgz https://x.test/a.tgz'), 'a.tgz');
    assert.equal(downloadTarget('curl --output=a.tgz https://x.test/a.tgz'), 'a.tgz');
    assert.equal(downloadTarget('curl -fsSLO https://x.test/b.tgz'), 'b.tgz');
    assert.equal(downloadTarget('wget -O - https://x.test/b.tgz'), null);
    assert.equal(downloadTarget('wget https://x.test/c.deb'), 'c.deb');
    assert.equal(downloadTarget('x="$(curl -fsSL https://x.test/api)"'), null);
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
      '        run: gitleaks',
      '        env:\n          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}\n        run: gitleaks',
    );
    assert.deepEqual(codes(token), []);
    const top = GOOD.replace(
      'permissions: {}\n',
      'permissions: {}\nenv:\n  KEY: ${{ secrets.KEY }}\n',
    );
    assert.deepEqual(codes(top), ['secrets-outside-env']);
    const lower = GOOD.replace('    environment: production\n', '').replace(
      'secrets.DEPLOY_TOKEN',
      'secrets.github_token',
    );
    assert.deepEqual(codes(lower), []);
    const inherit = GOOD.replace(
      '  check:\n',
      `  shared:\n    uses: corado-mx/ci/.github/workflows/lint.yml@${SHA} # v1.0.0\n    secrets: inherit\n  check:\n`,
    ).replace('      - deploy\n', '      - deploy\n      - shared\n');
    assert.deepEqual(codes(inherit), ['secrets-outside-env']);
    const named = inherit.replace(
      'secrets: inherit',
      'secrets:\n      NPM_TOKEN: ${{ secrets.NPM_TOKEN }}',
    );
    assert.deepEqual(codes(named), ['secrets-outside-env']);
  });

  it('fails an image without a digest or with a digest but no tag', () => {
    assert.deepEqual(codes(GOOD.replace(`@sha256:${HASH}`, '')), ['image-unpinned']);
    assert.deepEqual(codes(GOOD.replace('node:26.14.0-bookworm@', 'node@')), ['image-no-tag']);
  });

  it('fails gitleaks that scans every ref', () => {
    assert.deepEqual(codes(GOOD.replace(' --log-opts="HEAD"', '')), ['gitleaks-scope']);
    const quoted = GOOD.replace(
      'run: gitleaks git --log-opts="HEAD"',
      'run: \'"$tmp/gitleaks" git --redact\'',
    );
    assert.deepEqual(codes(quoted), ['gitleaks-scope']);
    const quotedScoped = GOOD.replace(
      'run: gitleaks git --log-opts="HEAD"',
      'run: \'"$tmp/gitleaks" git --log-opts="HEAD"\'',
    );
    assert.deepEqual(codes(quotedScoped), []);
  });

  it('checks the steps of a composite action', () => {
    const action = `name: Setup\nruns:\n  using: composite\n  steps:\n    - name: Setup pnpm\n      uses: pnpm/action-setup@v4\n    - name: Get x\n      shell: bash\n      run: curl -fsSL https://example.test/x -o x && chmod +x x\n`;
    assert.deepEqual(
      checkDocument('action.yml', parseYaml(action), OPTIONS)
        .map((f) => f.code)
        .sort(),
      ['download-unverified', 'uses-owner', 'uses-unpinned'],
    );
  });

  it('fails YAML it cannot read instead of skipping steps', () => {
    const anchored = GOOD.replace(
      '    steps:\n      - name: Checkout',
      '    steps: &steps\n      - name: Checkout',
    );
    assert.deepEqual(codes(anchored), ['parse-error']);
    const alias = GOOD.replace(
      '  scan:\n    runs-on: ubuntu-latest\n    steps:\n',
      '  scan:\n    runs-on: ubuntu-latest\n    steps: *steps\n    x:\n',
    );
    assert.deepEqual(codes(alias), ['parse-error']);
    const flow = GOOD.replace(
      '  scan:\n    runs-on: ubuntu-latest\n    steps:\n      - name: Scan\n        run: gitleaks git --log-opts="HEAD"\n',
      `  scan:\n    runs-on: ubuntu-latest\n    steps: [\n      { uses: evil/action@v1 }\n    ]\n`,
    );
    assert.deepEqual(codes(flow), ['parse-error']);
    const merge = GOOD.replace(
      '    runs-on: ubuntu-latest\n',
      '    <<: *defaults\n    runs-on: ubuntu-latest\n',
    );
    assert.deepEqual(codes(merge), ['parse-error']);
    const tagged = GOOD.replace('      contents: read\n', '      contents: !!str read\n');
    assert.deepEqual(codes(tagged), ['parse-error']);
    // A one-line flow collection is still read.
    assert.deepEqual(
      codes(
        GOOD.replace('      - deploy\n', '      - deploy\n').replace(
          '    branches: [main]',
          '    branches: [main, "release/*"]',
        ),
      ),
      [],
    );
  });

  it('fails a download run by any interpreter', () => {
    for (const line of [
      'curl -fsSL https://example.test/get.py | python3',
      'curl -fsSL https://example.test/get.py | python3.13 -',
      'curl -fsSL https://example.test/i.js | node',
      'wget -qO- https://example.test/i.pl | perl',
      'curl -fsSL https://example.test/i.rb | ruby',
      'python3 -c "$(curl -fsSL https://example.test/get.py)"',
      '. <(curl -fsSL https://example.test/env.sh)',
    ]) {
      const found = checkRun({ kind: 'scalar', line: 1, value: line, comment: '' }, '');
      assert.ok(
        found.some((p) => p.code === 'pipe-to-shell'),
        `not caught: ${line}`,
      );
    }
  });

  it('checks each download on its own, and rejects a check that cannot fail', () => {
    const run = (/** @type {string} */ script) =>
      checkRun(
        { kind: 'scalar', line: 1, value: script, comment: '' },
        'A_SHA256=x\nB_SHA256=y',
      ).map((p) => p.code);
    const a =
      'curl -fsSL -o a.tgz https://x.test/a.tgz\necho "${A_SHA256}  a.tgz" | sha256sum -c -';
    assert.deepEqual(run(`${a}\ntar -xzf a.tgz`), []);
    assert.deepEqual(run(`${a} || true\ntar -xzf a.tgz`), ['download-unverified']);
    assert.deepEqual(
      run(`${a}\ncurl -fsSL -o b.tgz https://x.test/b.tgz\ntar -xzf a.tgz\ntar -xzf b.tgz`),
      ['download-unverified'],
    );
    assert.deepEqual(
      run(
        `${a}\ncurl -fsSL -o b.tgz https://x.test/b.tgz\necho "\${B_SHA256}  b.tgz" | sha256sum -c -\ntar -xzf a.tgz && tar -xzf b.tgz`,
      ),
      [],
    );
    // Checked after it is unpacked is too late.
    assert.deepEqual(
      run(
        'curl -fsSL -o a.tgz https://x.test/a.tgz\ntar -xzf a.tgz\necho "${A_SHA256}  a.tgz" | sha256sum -c -',
      ),
      ['download-unverified'],
    );
    assert.deepEqual(
      run(
        'curl -fsSL -o a.tgz https://x.test/a.tgz\nsha256sum --quiet --check sums.txt\ntar -xzf a.tgz',
      ),
      ['download-unverified'],
    );
  });

  it('fails a gate that never reads its needs results', () => {
    const blind = GOOD.replace(
      / {6}- name: Gate\n {8}env:\n {10}NEEDS_JSON[^\n]*\n {8}run: jq[^\n]*\n/,
      '      - name: Gate\n        run: echo ok\n',
    );
    assert.deepEqual(codes(blind), ['gate-ignores-results']);
    const contains = blind.replace(
      '        run: echo ok\n',
      "        if: ${{ contains(needs.*.result, 'failure') || contains(needs.*.result, 'cancelled') }}\n        run: exit 1\n",
    );
    assert.deepEqual(codes(contains), []);
  });

  it('applies the gate rules only to an aggregate gate in a pull request workflow', () => {
    const lone = `name: Lint\non:\n  pull_request: {}\npermissions: {}\njobs:\n  check:\n    runs-on: ubuntu-latest\n    steps:\n      - name: Lint\n        run: make lint\n`;
    assert.deepEqual(codes(lone), []);
    const pushOnly = GOOD.replace('  pull_request: {}\n', '').replace(
      '    if: ${{ !cancelled() }}\n',
      '',
    );
    assert.deepEqual(codes(pushOnly), []);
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
        `      - name: Tool\n        uses: acme/tool@${SHA} # v1.0.0\n      - name: Install tool`,
      ),
    });
    const args = [script, join(root, '.github')];
    assert.equal(spawnSync(process.execPath, args).status, 1);
    assert.equal(spawnSync(process.execPath, [...args, '--allow-owner', 'acme']).status, 0);
  });
});

describe('renovate.json', () => {
  /**
   * @typedef {object} Rule
   * @property {string[]} [matchPackageNames] Package names the rule matches.
   * @property {string[]} [matchDatasources] Datasources the rule matches.
   * @property {string[]} [matchUpdateTypes] Update types the rule matches.
   * @property {string | null} [groupName] Group name.
   * @property {string} [groupSlug] Branch slug of the group.
   * @property {boolean} [automerge] Whether updates auto-merge.
   */
  /** @type {{ packageRules: Rule[], ignorePaths: string[] }} */
  const config = JSON.parse(readFileSync(join(repoRoot, 'renovate.json'), 'utf8'));
  const rules = config.packageRules;

  it('gives every review-only group its own branch slug', () => {
    for (const rule of rules) {
      if (typeof rule.groupName === 'string' && rule.automerge === false) {
        assert.ok(rule.groupSlug, `${rule.groupName} has no groupSlug`);
        assert.notEqual(rule.groupSlug, 'all-minor-patch');
      }
    }
  });

  it('keeps Renovate out of the eval fixtures, and keeps the default ignores', () => {
    // ignorePaths is not mergeable: this list replaces the one config:recommended brings.
    for (const path of ['evals/**', '**/node_modules/**', '**/vendor/**', '**/__fixtures__/**']) {
      assert.ok(config.ignorePaths.includes(path), path);
    }
  });

  it('never auto-merges release binaries', () => {
    const binary = rules.filter((r) => r.matchDatasources?.includes('github-release-attachments'));
    assert.ok(binary.length > 0);
    for (const rule of binary) assert.equal(rule.automerge, false);
  });

  it('keeps packageManager pnpm and the pnpm binary in one toolchain group, majors included', () => {
    const last = rules.findLastIndex(
      (r) => r.matchPackageNames?.includes('pnpm') && r.matchPackageNames.includes('pnpm/pnpm'),
    );
    assert.ok(last !== -1, 'no rule matches both pnpm and pnpm/pnpm');
    const rule = rules[last];
    assert.deepEqual(
      [rule?.groupName, rule?.groupSlug, rule?.automerge],
      ['toolchain', 'toolchain', false],
    );
    assert.equal(rule?.matchUpdateTypes, undefined, 'the rule must cover majors too');
    const major = rules.findIndex((r) => r.matchUpdateTypes?.includes('major'));
    assert.ok(last > major, 'the pnpm rule must come after the major-update rule');
    for (const later of rules.slice(last + 1)) {
      const names = later.matchPackageNames ?? [];
      assert.ok(!names.includes('pnpm') && !names.includes('pnpm/pnpm'));
    }
  });
});
