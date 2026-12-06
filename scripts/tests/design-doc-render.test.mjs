import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';

import {
  checkPage,
  loadDependencies,
  main,
  renderPage,
  SCRIPT,
  STYLE,
  validateConfig,
} from '../../skills/design-doc/scripts/render.mjs';

const dir = mkdtempSync(join(tmpdir(), 'design-doc-render-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const loaded = await loadDependencies(process.cwd());
if (loaded.deps === null) throw new Error(`install the dev dependencies: ${loaded.missing}`);
const deps = loaded.deps;

/** A valid config with one design and one research area. */
const baseConfig = {
  title: 'Example design',
  lede: 'What it is.',
  eyebrow: 'owner/repo · design',
  brand: 'example',
  meta: [{ label: 'Status', value: 'Draft', tone: 'warn' }],
  design: 'design.md',
  research: { overview: 'research.md', areas: ['area-one'] },
  replace: {},
  text: {},
};

/**
 * Writes drafts into a new folder and returns its path.
 * @param {Record<string, string>} files File name to text.
 * @returns {string} The folder.
 */
function drafts(files) {
  const src = mkdtempSync(join(dir, 'src-'));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(src, name), text);
  return src;
}

/**
 * Runs a function with stdout and stderr captured.
 * @template T
 * @param {() => Promise<T>} fn The function.
 * @returns {Promise<{ result: T, out: string }>} Its result and what it printed to stdout.
 */
async function quiet(fn) {
  /** @type {string[]} */
  const written = [];
  const stdout = process.stdout.write;
  const stderr = process.stderr.write;
  process.stdout.write = (chunk) => {
    written.push(String(chunk));
    return true;
  };
  process.stderr.write = () => true;
  try {
    return { result: await fn(), out: written.join('') };
  } finally {
    process.stdout.write = stdout;
    process.stderr.write = stderr;
  }
}

const goodDrafts = {
  'design.md': [
    '# Example: design',
    '',
    'Status: draft, not for the page.',
    '',
    'Built on the [overview](research.md) and [area-one.md](area-one.md#tools).',
    '',
    '## Goals',
    '',
    '```ts',
    'const a = 1;',
    '```',
  ].join('\n'),
  'research.md': '# Research\n\nSee [goals](#method).\n\n## Method\n\nRead things.\n',
  'area-one.md': '# Area one\n\n## Tools\n\n| A | B |\n|---|---|\n| 1 | 2 |\n',
};

describe('renderPage: one page from the drafts', () => {
  it('drops the H1 and the Status line, rewrites draft links and highlights code', () => {
    const { html, failures } = renderPage({
      config: baseConfig,
      src: drafts(goodDrafts),
      pagePath: 'docs/design/example/DESIGN.html',
      deps,
    });
    assert.deepEqual(failures, []);
    assert.doesNotMatch(html, /Status: draft/);
    assert.match(html, /<a href="#research">overview<\/a>/);
    assert.match(html, /<a href="#area-one-tools">Area one<\/a>/);
    assert.match(html, /<a href="#research-method">goals<\/a>/);
    assert.match(html, /<h2 id="goals">Goals<\/h2>/);
    assert.match(html, /<details class="area" id="area-one">/);
    assert.match(html, /<span class="hljs-keyword">const<\/span>/);
    assert.match(html, /<div class="table"><table>/);
    assert.deepEqual(checkPage(html, dir), []);
  });

  it('reports every fence with no language or an unknown one, with file and line', () => {
    const { failures } = renderPage({
      config: baseConfig,
      src: drafts({
        ...goodDrafts,
        'research.md': '# Research\n\n```\nplain\n```\n\n```nosuchlang\nx\n```\n',
      }),
      pagePath: 'x',
      deps,
    });
    assert.deepEqual(
      failures.map((f) => f.code),
      ['fence-language-missing', 'fence-language-unknown'],
    );
    assert.match(failures[0].message, /^research\.md:3:/);
  });

  it('reports a replacement that does not match exactly once, and a missing draft', () => {
    const { failures } = renderPage({
      config: { ...baseConfig, replace: { 'design.md': [{ from: 'not in the text', to: 'x' }] } },
      src: drafts({ 'design.md': goodDrafts['design.md'], 'research.md': '# R\n' }),
      pagePath: 'x',
      deps,
    });
    assert.deepEqual(
      failures.map((f) => f.code),
      ['draft-missing', 'replace-mismatch'],
    );
  });
});

describe('checkPage: links and scripts', () => {
  it('fails on a broken anchor, a leftover draft link, a missing file and an external script', () => {
    const html =
      '<p id="a"></p><a href="#a">ok</a><a href="#nope">x</a><a href="other.md">y</a>' +
      '<a href="missing.png">z</a><a href="https://example.com">ok</a><script src="x.js"></script>';
    assert.deepEqual(
      checkPage(html, dir).map((f) => f.code),
      ['link-broken', 'link-draft', 'link-broken', 'script-external'],
    );
  });

  it('accepts a relative link to a file next to the page', () => {
    writeFileSync(join(dir, 'diagram.svg'), '<svg/>');
    assert.deepEqual(checkPage('<a href="diagram.svg">d</a>', dir), []);
  });
});

describe('review fixes: render', () => {
  it('4: refuses a heading that takes a page id, and a reserved or repeated area name', () => {
    const { failures } = renderPage({
      config: baseConfig,
      src: drafts({ ...goodDrafts, 'design.md': '# D\n\n## Research\n\n## Area one\n' }),
      pagePath: 'x',
      deps,
    });
    assert.deepEqual(
      failures.map((f) => f.code),
      ['duplicate-id', 'duplicate-id'],
    );
    const { problems } = validateConfig({
      ...baseConfig,
      research: { overview: 'research.md', areas: ['research', 'a', 'a'] },
    });
    assert.ok(problems.some((p) => p.includes('"research" is reserved')));
    assert.ok(problems.some((p) => p.includes('"a" is listed more than once')));
    assert.deepEqual(
      checkPage('<p id="x"></p><p id="x"></p>', dir).map((f) => f.code),
      ['duplicate-id'],
    );
  });

  it('6: reports a malformed percent escape as a broken link instead of crashing', () => {
    assert.deepEqual(
      checkPage('<a href="#bad%zz">a</a><a href="file%zz.png">b</a>', dir).map((f) => f.code),
      ['link-broken', 'link-broken'],
    );
  });

  it('7: gives repeated fences their own line in the draft as written', () => {
    const { failures } = renderPage({
      config: {
        ...baseConfig,
        replace: { 'research.md': [{ from: 'Intro.', to: 'Intro.\n\nMore.\n\nEven more.' }] },
      },
      src: drafts({
        ...goodDrafts,
        'research.md': '# R\n\nIntro.\n\n```\nx\n```\n\n```\nx\n```\n',
      }),
      pagePath: 'x',
      deps,
    });
    assert.deepEqual(
      failures.map((f) => f.message.split(': ')[0]),
      ['research.md:5', 'research.md:9'],
    );
  });

  it('8: takes the title from the first real H1 and reports later ones', () => {
    const area = '```md\n# Not the title\n```\n\n# Area one\n\n## Tools\n\n# Stray\n';
    const { html, failures } = renderPage({
      config: baseConfig,
      src: drafts({ ...goodDrafts, 'area-one.md': area }),
      pagePath: 'x',
      deps,
    });
    assert.match(html, /<summary><span>Area one<\/span><\/summary>/);
    assert.deepEqual(
      failures.map((f) => f.code),
      ['title-extra'],
    );
  });
});

describe('second review fixes: render', () => {
  it('F1: escapes every config and text value, quotes included', () => {
    const { html } = renderPage({
      config: {
        ...baseConfig,
        title: 'A <b>bold</b> title',
        meta: [{ label: 'L<i>', value: 'V & W', tone: 'warn" onclick="alert(1)' }],
        text: { footer: '<img src=x onerror=alert(1)>' },
      },
      src: drafts(goodDrafts),
      pagePath: 'x',
      deps,
    });
    assert.doesNotMatch(html, /onclick="alert|<img src=x|<b>bold<\/b>|<i>/);
    assert.match(html, /class="warn&quot; onclick=&quot;alert\(1\)"/);
    assert.match(html, /<title>A &lt;b&gt;bold&lt;\/b&gt; title<\/title>/);
  });

  it('F4: refuses an empty, absolute or escaping link', () => {
    const page = join(dir, 'page');
    mkdirSync(page, { recursive: true });
    writeFileSync(join(dir, 'outside.txt'), 'x');
    const failures = checkPage(
      '<a href="">a</a><a href="/etc/hosts">b</a><a href="../outside.txt">c</a>',
      page,
    );
    assert.deepEqual(
      failures.map((f) => f.code),
      ['link-broken', 'link-broken', 'link-broken'],
    );
  });
});

describe('validateConfig: every problem at once', () => {
  it('lists each missing or wrong key', () => {
    const { config, problems } = validateConfig({ title: '', meta: 'x', text: { nope: 'x' } });
    assert.equal(config, null);
    assert.ok(problems.length >= 6, problems.join('\n'));
    assert.ok(problems.some((p) => p.includes('"lede"')));
    assert.ok(problems.some((p) => p.includes('"design", "research" or both')));
    assert.ok(problems.some((p) => p.includes('"text" may only set')));
  });

  it('accepts the example config shipped with the skill', () => {
    const example = JSON.parse(
      readFileSync('skills/design-doc/references/agent-kit.design.json', 'utf8'),
    );
    assert.deepEqual(validateConfig(example).problems, []);
  });
});

describe('main: writes only a page that passes', () => {
  it('writes the page and exits 0', async () => {
    const src = drafts(goodDrafts);
    writeFileSync(join(src, 'design.json'), JSON.stringify(baseConfig));
    const out = join(dir, 'ok', 'DESIGN.html');
    const { result } = await quiet(() =>
      main(['--config', join(src, 'design.json'), '--out', out, '--json']),
    );
    assert.equal(result, 0);
    assert.ok(existsSync(out));
  });

  it('writes nothing and exits 1 when a check fails', async () => {
    const src = drafts({ ...goodDrafts, 'research.md': '# R\n\n[x](#nowhere)\n' });
    writeFileSync(join(src, 'design.json'), JSON.stringify(baseConfig));
    const out = join(dir, 'bad', 'DESIGN.html');
    const { result, out: printed } = await quiet(() =>
      main(['--config', join(src, 'design.json'), '--out', out, '--json']),
    );
    assert.equal(result, 1);
    assert.equal(JSON.parse(printed).failures[0].code, 'link-broken');
    assert.equal(existsSync(out), false);
  });

  it('exits 2 with an install hint when marked or highlight.js is missing', async () => {
    const src = drafts(goodDrafts);
    writeFileSync(join(src, 'design.json'), JSON.stringify(baseConfig));
    mkdirSync(join(dir, 'nodeps'), { recursive: true });
    const out = join(dir, 'nodeps', 'DESIGN.html');
    const { result: code, out: printed } = await quiet(() =>
      main(
        ['--config', join(src, 'design.json'), '--out', out, '--json'],
        process.cwd(),
        async () => ({
          deps: null,
          missing: ['marked', 'highlight.js'],
        }),
      ),
    );
    assert.equal(code, 2);
    const result = JSON.parse(printed);
    assert.equal(result.failures[0].code, 'dependency-missing');
    assert.match(result.failures[0].message, /pnpm add -D -E marked highlight\.js/);
    assert.equal(existsSync(out), false);
  });

  it('exits 2 on an unknown flag', async () => {
    const { result } = await quiet(() => main(['--nope']));
    assert.equal(result, 2);
  });
});

describe('shared page style', () => {
  it('matches the committed design page, so other pages that import it share its look', () => {
    const page = readFileSync('docs/design/agent-kit/DESIGN.html', 'utf8');
    assert.ok(page.includes(`<style>${STYLE}</style></head>`));
    assert.ok(page.includes(`<script>${SCRIPT}</script>`));
  });
});
