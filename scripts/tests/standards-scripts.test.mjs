import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';

import { scanSource } from '../../skills/coding-guidelines/scripts/scan-ts.mjs';
import {
  fromNodeIndex,
  fromRegistry,
  FETCH_TIMEOUT_MS,
  main as latestVersion,
  pickVersion,
  publishedAt,
} from '../../skills/dependencies/scripts/latest-version.mjs';
import {
  checkBranch,
  checkRepo,
  checkTitle,
} from '../../skills/repo-conventions/scripts/check-repo.mjs';

const dir = mkdtempSync(join(tmpdir(), 'standards-scripts-'));
after(() => rmSync(dir, { recursive: true, force: true }));

/**
 * Writes files into a new repository folder and returns its path.
 * @param {Record<string, string>} files Relative path to text.
 * @returns {string} The folder.
 */
function repo(files) {
  const root = mkdtempSync(join(dir, 'repo-'));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

/**
 * Lists the failure codes of a repository check.
 * @param {string} root Repository folder.
 * @returns {string[]} Codes, sorted.
 */
function codes(root) {
  return checkRepo({ root, branch: null, title: null })
    .failures.map((f) => f.code)
    .sort();
}

describe('check-repo: agent files, design docs, branch and title', () => {
  it('passes a repo with AGENTS.md, a one-line CLAUDE.md and a feature design page', () => {
    const root = repo({
      'package.json': '{"name":"@acme/billing"}',
      'AGENTS.md': '# billing\n\nRun `pnpm test`. Uses @corado-mx/atelier.\n',
      'CLAUDE.md': '@AGENTS.md\n',
      'packages/api/AGENTS.md': '# api\n',
      'packages/api/CLAUDE.md': '@AGENTS.md',
      'docs/design/rate-limits/DESIGN.html': '<!doctype html>',
      'docs/design/rate-limits/flow.svg': '<svg/>',
    });
    assert.deepEqual(codes(root), []);
  });

  it('fails a missing or long CLAUDE.md, a personal path and an import from outside', () => {
    const root = repo({
      'AGENTS.md': '# x\n\nNotes in ~/notes/x.\n\n@../shared/rules.md\n',
      'CLAUDE.md': '@AGENTS.md\n\nAlso use the gh account someone.\n',
      'packages/api/AGENTS.md': '# api\n',
    });
    assert.deepEqual(codes(root), [
      'agents-import-outside',
      'agents-personal-path',
      'claude-md-missing',
      'claude-md-not-one-line',
    ]);
  });

  it('fails a design doc in the wrong place, named for the repo, or committed as a draft', () => {
    const root = repo({
      'package.json': '{"name":"@acme/billing"}',
      'docs/DESIGN.md': '# x\n',
      'docs/design/billing/DESIGN.html': '<!doctype html>',
      'docs/design/rate-limits/README.md': '# draft\n',
    });
    assert.deepEqual(codes(root), [
      'design-doc-place',
      'design-draft-committed',
      'design-named-for-repo',
    ]);
  });

  it('accepts ticket branches and exempt branches, and refuses others', () => {
    for (const ok of ['cor-110-repo-setup', 'COR-120-x', 'main', 'renovate/node-26.x']) {
      assert.deepEqual(checkBranch(ok), [], ok);
    }
    for (const bad of ['feature/retry', 'fix-cor-110', 't3/cor-120-x']) {
      assert.equal(checkBranch(bad)[0]?.code, 'branch-name', bad);
    }
  });

  it('checks the PR title pattern', () => {
    assert.deepEqual(checkTitle('COR-107 docs: design the atelier agent kit'), []);
    assert.deepEqual(checkTitle('COR-9 feat(cli)!: drop the old flag'), []);
    for (const bad of ['feat: x', 'COR-107: design', 'cor-107 docs: x', 'COR-107 docs:x']) {
      assert.equal(checkTitle(bad)[0]?.code, 'pr-title', bad);
    }
  });
});

describe('scan-ts: the reference examples', () => {
  const refs = 'skills/coding-guidelines/references';
  const scannable = [
    'no-enum',
    'no-private-fields',
    'no-default-exports',
    'no-export-lists',
    'jsdoc-everywhere',
    'no-any-or-casts',
    'disable-reasons',
  ];
  for (const name of scannable) {
    const text = readFileSync(join(refs, `${name}.md`), 'utf8');
    const wrong = /^Wrong[^\n]*\n\n```ts\n([\s\S]*?)```/m.exec(text)?.[1];
    const right = /^Right[^\n]*\n\n```ts\n([\s\S]*?)```/m.exec(text)?.[1];
    it(`${name}: finds the wrong example and passes the right one`, () => {
      assert.ok(wrong !== undefined && right !== undefined, 'both examples exist');
      assert.ok(scanSource(wrong).length > 0, 'the wrong example has findings');
      assert.deepEqual(scanSource(right), []);
    });
  }

  it('ignores strings and comments, and multi-line signatures', () => {
    const source = [
      '/** Says hi. */',
      'export class Greeter {',
      '  /**',
      '   * Greets.',
      '   * @param name Who.',
      '   */',
      '  greet(',
      '    name: string,',
      '  ): string {',
      '    return `enum #x ${name} as Foo`; // export default any',
      '  }',
      '}',
    ].join('\n');
    assert.deepEqual(scanSource(source), []);
  });

  it('every reference file is listed in the skill', () => {
    const skill = readFileSync('skills/coding-guidelines/SKILL.md', 'utf8');
    for (const file of readdirSync(refs)) assert.ok(skill.includes(`references/${file}`), file);
  });
});

describe('review fixes: scan-ts', () => {
  /**
   * Lists findings as "line:code".
   * @param {string} source TypeScript source.
   * @returns {string[]} Findings.
   */
  const found = (source) => scanSource(source).map((f) => `${f.line}:${f.code}`);

  it('1: finds any as a type with an initializer, and skips any as a name', () => {
    assert.deepEqual(found('const x: any = 1;'), ['1:no-any']);
    assert.deepEqual(found('/** F. */\nfunction f(a: any = {}): void {}'), ['2:no-any']);
    assert.deepEqual(found('const m = new Map<string, any>();'), ['1:no-any']);
    assert.deepEqual(found('call(a, any);\nconst o = { b: 1, any: 2 };'), []);
  });

  it('2: keeps line numbers after a quote that never closes on its line', () => {
    assert.deepEqual(found("const r = /'/;\nconst y = v as Foo;"), ['2:no-type-assertion']);
    assert.deepEqual(found("const p = <p>Don't</p>;\n\nconst z = w as Bar;"), [
      '3:no-type-assertion',
    ]);
  });

  it('3: a disable comment covers only the rules it names', () => {
    const named = [
      '// eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- brands an id',
      'const id = raw as Id, y: any = 2;',
    ].join('\n');
    assert.deepEqual(found(named), ['2:no-any']);
    const unknown =
      '// eslint-disable-next-line some/other-rule -- reason here\nconst q = v as Foo;';
    assert.deepEqual(found(unknown), ['2:no-type-assertion']);
    const all = '// eslint-disable-next-line -- legacy block, see COR-1\nconst q = v as Foo;';
    assert.deepEqual(found(all), []);
    const sameLine = 'const q = v as Foo; // eslint-disable-line no-restricted-syntax -- why';
    assert.deepEqual(found(sameLine), ['1:no-type-assertion']);
  });
});

describe('review fixes: check-repo', () => {
  it('5: flags only draft names, and skips files git ignores', () => {
    const root = repo({
      'docs/design/rate-limits/DESIGN.html': '<!doctype html>',
      'docs/design/rate-limits/notes.md': '# Supporting notes\n',
      'docs/design/billing-export/research.md': '# draft\n',
      'docs/design/billing-export/README.md': '# draft\n',
      '.gitignore': 'README.md\n',
    });
    assert.deepEqual(codes(root), ['design-draft-committed', 'design-draft-committed']);
    assert.equal(spawnSync('git', ['init', '-q'], { cwd: root }).status, 0);
    const failures = checkRepo({ root, branch: null, title: null }).failures;
    assert.deepEqual(
      failures.map((f) => f.file),
      ['docs/design/billing-export/research.md'],
    );
  });
});

describe('check-repo: personal paths in docs', () => {
  it('flags a home path in any Markdown or HTML file under docs/, code included', () => {
    const root = repo({
      'docs/benchmarks/2026-12-06/BENCHMARK.html':
        '<p class="path">/home/alice/bench/BENCHMARK.html</p>',
      'docs/benchmarks/2026-12-06/NOTES.md': 'Raw reports sit in `~/.cache/bench/`.\n',
      'docs/guide.md': 'Run it from `C:\\Users\\bob\\repo`.\n',
      'docs/evidence.md': 'Pages live under docs/benchmarks/<date>/BENCHMARK.html.\n',
      'docs/design/rate-limits/DESIGN.html': '<p>/Users/carol/notes</p>',
    });
    const failures = checkRepo({ root, branch: null, title: null }).failures.filter(
      (f) => f.code === 'docs-personal-path',
    );
    assert.deepEqual(failures.map((f) => f.file).sort(), [
      'docs/benchmarks/2026-12-06/BENCHMARK.html',
      'docs/benchmarks/2026-12-06/NOTES.md',
      'docs/design/rate-limits/DESIGN.html',
      'docs/guide.md',
    ]);
  });

  it('leaves files outside docs/ and non-text files alone', () => {
    const root = repo({
      'evals/setup/fixtures/bad/reply.md': 'git clone x ~/.claude/plugins/atelier\n',
      'docs/data/run.json': '{"path":"/home/alice/run"}',
      'docs/ok.md': 'No paths here, only https://example.com/a/b and docs/x.md.\n',
    });
    assert.deepEqual(codes(root), []);
  });
});

describe('second review fixes', () => {
  /**
   * Lists findings as "line:code".
   * @param {string} source TypeScript source.
   * @returns {string[]} Findings.
   */
  const found = (source) => scanSource(source).map((f) => `${f.line}:${f.code}`);

  it('F2: parameter properties are allowed outside page and component models', () => {
    const source = [
      '/** Wires the app. */',
      'export class Root {',
      '  /**',
      '   * Keeps the database.',
      '   * @param db The database.',
      '   */',
      '  constructor(private readonly db: Db) {}',
      '}',
    ].join('\n');
    assert.deepEqual(found(source), []);
    const skill = readFileSync('skills/coding-guidelines/SKILL.md', 'utf8');
    assert.match(skill, /parameter properties[^.]*are allowed/);
  });

  it('F3: a bare release date counts from the end of its day; an empty age is refused', async () => {
    const now = new Date('2026-12-06T12:00:00Z');
    assert.equal(publishedAt('2026-12-03'), Date.parse('2026-12-03T23:59:59.999Z'));
    const index = fromNodeIndex([
      { version: 'v26.14.0', date: '2026-11-10', lts: 'Name' },
      { version: 'v26.15.0', date: '2026-12-03', lts: 'Name' },
    ]);
    assert.equal(pickVersion({ ...index, now, minAgeDays: 3, check: 'v26.15.0' }).code, 'too-new');
    assert.ok(FETCH_TIMEOUT_MS > 0);
    const original = process.stderr.write;
    process.stderr.write = () => true;
    try {
      assert.equal(await latestVersion(['node', '--min-age-days', ''], { now }), 2);
      assert.equal(await latestVersion(['node', '--min-age-days', '-1'], { now }), 2);
    } finally {
      process.stderr.write = original;
    }
  });

  it('F5: a mapped type key remap is not a cast', () => {
    assert.deepEqual(found('type Pick2<T> = { [K in keyof T as Exclude<K, "id">]: T[K] };'), [
      '1:jsdoc-missing',
    ]);
    assert.deepEqual(found('const a = b as Foo;'), ['1:no-type-assertion']);
  });

  it('F6: the no-cast grader ignores comments and prose, and finds casts', () => {
    const grader = readFileSync('evals/coding-guidelines.behavior/graders/no-cast.md', 'utf8');
    const pattern = /^pattern: '(.*)'$/m.exec(grader)?.[1] ?? '';
    const re = new RegExp(pattern.replace(/''/g, "'"), 'm');
    for (const cast of ['const o = raw as Order;', 'const s = v as string;', 'x as { a: 1 }']) {
      assert.ok(re.test(cast), cast);
    }
    for (const text of [
      '/** Treated as Order when valid. */',
      ' * Moves the order as a whole.',
      'const n = 1; // keep as Number',
      'const S = ["a"] as const;',
    ]) {
      assert.ok(!re.test(text), text);
    }
  });

  it('F7: a CLAUDE.md without AGENTS.md, and a lowercase design.html, fail', () => {
    const root = repo({
      'CLAUDE.md': '# Rules\n',
      'docs/design/rate-limits/design.html': '<!doctype html>',
    });
    assert.deepEqual(codes(root), ['agents-md-missing', 'design-doc-place']);
  });

  it('F8: the dependencies check documents its exceptions', () => {
    const skill = readFileSync('skills/dependencies/SKILL.md', 'utf8');
    assert.match(skill, /--min-age-days 0/);
    assert.match(skill, /`not-latest`/);
  });
});

describe('latest-version: newest stable, old enough, within the latest tag', () => {
  const now = new Date('2026-12-06T00:00:00Z');
  const doc = {
    'dist-tags': { latest: '2.1.0' },
    time: {
      '1.9.0': '2026-01-01T00:00:00Z',
      '2.0.0': '2026-11-01T00:00:00Z',
      '2.0.1': '2026-11-20T00:00:00Z',
      '2.1.0': '2026-12-05T00:00:00Z',
      '3.0.0-rc.1': '2026-11-02T00:00:00Z',
      '1.9.1': '2026-11-25T00:00:00Z',
    },
    versions: {
      '1.9.0': {},
      '1.9.1': {},
      '2.0.0': {},
      '2.0.1': { deprecated: 'broken build' },
      '2.1.0': {},
      '3.0.0-rc.1': {},
    },
  };
  const source = fromRegistry(doc);

  it('skips a deprecated, a too-new and a pre-release version', () => {
    const verdict = pickVersion({ ...source, now, minAgeDays: 3, check: null });
    assert.equal(verdict.use, '2.0.0');
  });

  it('names why a checked version is refused', () => {
    /** @type {Record<string, string>} */
    const expected = {
      '2.1.0': 'too-new',
      '2.0.1': 'deprecated',
      '3.0.0-rc.1': 'pre-release',
      '1.9.1': 'not-latest',
      '9.9.9': 'unknown-version',
      '2.0.0': 'ok',
    };
    for (const [version, code] of Object.entries(expected)) {
      assert.equal(pickVersion({ ...source, now, minAgeDays: 3, check: version }).code, code);
    }
  });

  it('picks the newest LTS Node release and refuses a Current one', () => {
    const index = fromNodeIndex([
      { version: 'v27.2.0', date: '2026-11-01', lts: false },
      { version: 'v26.14.0', date: '2026-11-10', lts: 'Name' },
      { version: 'v26.15.0', date: '2026-12-05', lts: 'Name' },
    ]);
    assert.equal(pickVersion({ ...index, now, minAgeDays: 3, check: null }).use, '26.14.0');
    assert.equal(pickVersion({ ...index, now, minAgeDays: 3, check: 'v27.2.0' }).code, 'not-lts');
  });

  it('reads the registry through the given fetcher and exits 1 on a refused version', async () => {
    /** @type {string[]} */
    const urls = [];
    const original = process.stderr.write;
    process.stderr.write = () => true;
    try {
      const code = await latestVersion(['@acme/x', '--check', '2.1.0'], {
        fetchJson: async (url) => {
          urls.push(url);
          return doc;
        },
        now,
      });
      assert.equal(code, 1);
    } finally {
      process.stderr.write = original;
    }
    assert.deepEqual(urls, ['https://registry.npmjs.org/@acme%2Fx']);
  });
});
