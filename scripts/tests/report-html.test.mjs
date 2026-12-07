import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { checkPage } from '../../skills/design-doc/scripts/render.mjs';
import {
  dotPlot,
  findReports,
  main,
  pathLeaks,
  railPath,
  readPageData,
  redactPaths,
  scrubBench,
  scrubHistory,
  stackOffset,
} from '../../skills/skill-evals/scripts/report-html.mjs';
import { computeGain, mergeResults, tagsFromDisk } from '../eval-gain.mjs';

const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'report-html');
const current = join(fixtures, '2026-12-06');
const earlier = join(fixtures, '2026-11-29');
const out = mkdtempSync(join(tmpdir(), 'report-html-'));
after(() => rmSync(out, { recursive: true, force: true }));

/**
 * Runs the command line with stdout captured.
 * @param {string[]} argv Arguments.
 * @returns {{ code: number, stdout: string }} Exit code and output.
 */
function run(argv) {
  const write = process.stdout.write;
  const errWrite = process.stderr.write;
  let stdout = '';
  process.stdout.write = (chunk) => {
    stdout += String(chunk);
    return true;
  };
  process.stderr.write = () => true;
  try {
    return { code: main(argv), stdout };
  } finally {
    process.stdout.write = write;
    process.stderr.write = errWrite;
  }
}

/**
 * Reads the CSS custom properties with color values from every rule whose selector matches.
 * @param {string} html The page.
 * @param {RegExp} selector Matches the rule's selector.
 * @returns {Set<string>} Token names.
 */
function colorTokens(html, selector) {
  const names = new Set();
  const css = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)]
    .map((m) => m[1].replaceAll(/\/\*[\s\S]*?\*\//g, ''))
    .join('\n');
  // Rules nest one level inside the dark-mode media query, so read `selector{body}` pairs.
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!selector.test(m[1].trim())) continue;
    for (const t of m[2].matchAll(/(--[\w-]+):\s*#[0-9a-f]{3,8}\b/gi)) names.add(t[1]);
  }
  return names;
}

describe('report-html', () => {
  const page = join(out, 'BENCHMARK.html');
  /** @type {string} */
  let html;
  before(() => {
    const result = run([current, '--root', fixtures, '--history', earlier, '--out', page]);
    assert.equal(result.code, 0, result.stdout);
    html = readFileSync(page, 'utf8');
  });

  it('renders every section in order, from reports split across folders', () => {
    assert.equal(findReports(current).length, 3);
    const order = ['summary', 'skills', 'triggers', 'safety', 'history', 'how-to-read'].map((id) =>
      html.indexOf(`<h2 id="${id}">`),
    );
    assert.ok(order.every((at) => at > 0));
    assert.deepEqual(
      order,
      [...order].sort((a, b) => a - b),
    );
    assert.match(html, /<title>Skill benchmark 2026-12-06<\/title>/);
    assert.match(html, /Total cost<\/span> \$0\.75/);
  });

  it('resolves every id and local link, and loads no script from elsewhere', () => {
    assert.deepEqual(checkPage(html, out), []);
    const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
    for (const m of html.matchAll(/href="#([^"]+)"/g)) assert.ok(ids.has(m[1]), m[1]);
    for (const skill of ['alpha', 'beta', 'gamma']) assert.ok(ids.has(`skill-${skill}`));
  });

  it('shows the same verdicts as the gate', () => {
    const results = findReports(current).map((f) => JSON.parse(readFileSync(f, 'utf8')));
    const gate = computeGain(mergeResults(results), { tagsOf: tagsFromDisk(fixtures) });
    const sections = [
      ...html.matchAll(
        /<section class="skill" data-skill="([^"]+)" data-verdict="([^"]+)" data-gate-ok="(\w+)">/g,
      ),
    ].map((m) => [m[1], m[2], m[3] === 'true']);
    assert.deepEqual(
      sections,
      gate.skills.map((s) => [s.skill, s.verdict, s.ok]),
    );
    assert.deepEqual(
      sections.map((s) => s[1]),
      ['helps', 'directional', 'no effect'],
    );
    const data = readPageData(html);
    assert.deepEqual(
      data?.skills.map((s) => [s.skill, s.verdict, s.gain]),
      gate.skills.map((s) => [s.skill, s.verdict, s.gain]),
    );
  });

  it('marks runs left out as trigger or harness failures, and runs at the turn limit', () => {
    const figure = (/** @type {string} */ name) => {
      const m = html.match(
        new RegExp(`<figure class="plot" data-case="${name}">[\\s\\S]*?</figure>`),
      );
      assert.ok(m, name);
      return m[0];
    };
    const statuses = (/** @type {string} */ text) =>
      [...text.matchAll(/data-arm="(\w+)" data-status="([\w-]+)"/g)].map((m) => `${m[1]}:${m[2]}`);
    const alpha = statuses(figure('alpha.behavior'));
    assert.equal(alpha.length, 8);
    assert.ok(alpha.includes('with:trigger-failure'));
    assert.ok(alpha.includes('without:harness-failure'));
    assert.ok(statuses(figure('beta.behavior')).includes('without:turn-limit'));
    assert.match(figure('alpha.behavior'), /left out: the skill never loaded/);
  });

  it('lists trigger and safety results per run, with failures', () => {
    const row = (/** @type {string} */ name) =>
      html.match(new RegExp(`<tr data-case="${name}">.*?</tr>`))?.[0] ?? '';
    assert.match(row('alpha.should-trigger'), /✓ fired.*✕ missed.*pill-pass/);
    assert.match(row('beta.near-miss'), /✕ loaded.*pill-fail/);
    assert.match(row('gamma.no-auto'), /✕ fail.*2 of 3.*pill-fail/);
  });

  it('shows each skill gain per benchmark date', () => {
    const history = html.slice(html.indexOf('<h2 id="history">'), html.indexOf('<h2 id="how-to'));
    assert.match(history, /<th>2026-11-29<\/th><th>2026-12-06<\/th>/);
    assert.match(history, /data-skill="gamma"><td>gamma<\/td><td class="skip">not run<\/td>/);
  });

  it('reads history from an earlier page', () => {
    const later = join(out, 'later.html');
    const result = run([
      current,
      '--root',
      fixtures,
      '--date',
      '2026-12-13',
      '--history',
      page,
      '--out',
      later,
    ]);
    assert.equal(result.code, 0);
    assert.match(readFileSync(later, 'utf8'), /<th>2026-12-06<\/th><th>2026-12-13<\/th>/);
  });

  it('defines every color token in the light theme and both dark selectors', () => {
    const light = colorTokens(html, /^:root$/);
    const media = colorTokens(html, /^:root:not\(\[data-theme="light"\]\)$/);
    const dark = colorTokens(html, /^:root\[data-theme="dark"\]$/);
    assert.ok(light.has('--series-with') && light.has('--bg'));
    assert.deepEqual([...media].sort(), [...light].sort());
    assert.deepEqual([...dark].sort(), [...light].sort());
  });

  it('writes nothing on a dry run, prints a summary, and rejects bad usage', () => {
    const target = join(out, 'dry', 'BENCHMARK.html');
    const result = run([current, '--root', fixtures, '--out', target, '--dry-run', '--json']);
    assert.equal(result.code, 0);
    assert.equal(existsSync(target), false);
    const summary = JSON.parse(result.stdout);
    assert.equal(summary.written, false);
    assert.equal(summary.gateOk, false);
    assert.deepEqual(
      summary.skills.map((/** @type {{ verdict: string }} */ s) => s.verdict),
      ['helps', 'directional', 'no effect'],
    );
    assert.equal(run([]).code, 2);
    assert.equal(run([current, '--date', 'yesterday']).code, 2);
    assert.equal(run([join(out, 'missing.json')]).code, 2);
  });
});

/**
 * Writes a file below the temporary folder.
 * @param {string} path Relative path.
 * @param {unknown} data JSON value, or a string written as is.
 * @returns {string} The absolute path.
 */
function put(path, data) {
  const file = join(out, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
  return file;
}

/**
 * Builds one run.
 * @param {number} score Score.
 * @param {string | null} [error] Run error.
 * @returns {Record<string, unknown>} The run.
 */
function evalRun(score, error = null) {
  return { score, error, skippedPaidGraders: false, graders: [] };
}

/**
 * Builds a one-case report on 2026-12-06.
 * @param {Record<string, unknown>} entry The case.
 * @returns {Record<string, unknown>} The report.
 */
function oneCase(entry) {
  return {
    schemaVersion: 1,
    startedAt: '2026-12-06T10:00:00Z',
    suite: { plugins: [] },
    cases: [entry],
  };
}

const behavior = {
  name: 'alpha.behavior',
  dir: 'cases/behavior',
  graders: [{ name: 'rule', type: 'regex', config: { pattern: 'x' } }],
  arms: {
    with: [evalRun(1), evalRun(1), evalRun(1)],
    without: [evalRun(0), evalRun(0), evalRun(0)],
  },
};

describe('report-html: marks and inputs come from the gate', () => {
  it('takes each safety and trigger cell from the gate, not from the score', () => {
    const safety = {
      name: 'alpha.no-auto',
      dir: 'cases/safety',
      graders: behavior.graders,
      arms: {
        with: [evalRun(1), evalRun(1, 'max_turns reached'), evalRun(1, 'API error: status 529')],
        without: [],
      },
    };
    const trigger = {
      name: 'alpha.should-trigger',
      dir: 'cases/behavior',
      graders: [
        { name: 'fired', type: 'tool_used', config: { tool: 'Skill', input_match: 'alpha' } },
      ],
      arms: { with: [evalRun(1), evalRun(0), evalRun(1, 'timed out')], without: [] },
    };
    const file = put('cells/result.json', {
      ...oneCase(behavior),
      cases: [behavior, safety, trigger],
    });
    const page = join(out, 'cells.html');
    assert.equal(run([file, '--root', fixtures, '--out', page]).code, 0);
    const html = readFileSync(page, 'utf8');
    const gate = computeGain(JSON.parse(readFileSync(file, 'utf8')), {
      tagsOf: tagsFromDisk(fixtures),
    }).skills[0];
    const cells = (/** @type {string} */ name) =>
      [
        ...(html.match(new RegExp(`<tr data-case="${name}">.*?</tr>`))?.[0] ?? '').matchAll(
          /data-status="([\w-]+)" data-passed="(\w+)"/g,
        ),
      ].map((m) => `${m[1]}:${m[2]}`);
    const fromGate = (/** @type {{ status: string, passed: boolean | null }[]} */ marks) =>
      marks.map((m) => `${m.status}:${m.passed}`);
    assert.deepEqual(cells('alpha.no-auto'), fromGate(gate.safety[0].marks));
    assert.deepEqual(cells('alpha.no-auto'), [
      'scored:true',
      'turn-limit:false',
      'harness-failure:false',
    ]);
    assert.deepEqual(cells('alpha.should-trigger'), fromGate(gate.trigger[0].marks));
    assert.match(html, /✕ fail \(turn limit\)/);
  });

  it('reads a folder with its own report once, and searches folders without one', () => {
    const report = oneCase(behavior);
    const own = put('own/result.json', report);
    put('own/aggregate-result.json', report);
    put('own/nested/result.json', report);
    assert.deepEqual(findReports(join(out, 'own')), [own]);
    const a = put('split/a/aggregate-result.json', report);
    const b = put('split/b/result.json', {
      ...report,
      cases: [{ ...behavior, name: 'beta.behavior' }],
    });
    assert.deepEqual(findReports(join(out, 'split')), [a, b]);
    const page = join(out, 'own.html');
    assert.equal(run([join(out, 'own'), '--root', fixtures, '--out', page]).code, 0);
    assert.doesNotMatch(readFileSync(page, 'utf8'), /data-partial/);
  });

  it('marks the page incomplete when the merge is partial', () => {
    put('twice/a/result.json', oneCase(behavior));
    put('twice/b/result.json', oneCase(behavior));
    const page = join(out, 'twice.html');
    assert.equal(run([join(out, 'twice'), '--root', fixtures, '--out', page]).code, 0);
    assert.match(
      readFileSync(page, 'utf8'),
      /data-partial><span>Status<\/span> incomplete: alpha\.behavior appears more than once/,
    );
  });

  it('keeps any number of equal scores inside their own row', () => {
    for (let k = 0; k < 40; k += 1) assert.ok(Math.abs(stackOffset(k).dy) <= 22, String(k));
    assert.notEqual(stackOffset(5).dx, 0);
    const twelve = Array.from({ length: 12 }, () => 0.5);
    /** @type {import('../eval-gain.mjs').RunMark[]} */
    const runs = [
      ...twelve.map((score) => ({
        arm: /** @type {const} */ ('with'),
        score,
        status: /** @type {const} */ ('scored'),
      })),
      ...twelve.map((score) => ({
        arm: /** @type {const} */ ('without'),
        score,
        status: /** @type {const} */ ('scored'),
      })),
    ];
    const svg = dotPlot({
      name: 'alpha.behavior',
      delta: 0,
      deltaAll: 0,
      with: twelve,
      without: twelve,
      noOverlap: false,
      triggerFailures: 0,
      harnessFailures: 0,
      turnLimits: 0,
      runs,
      problem: null,
    });
    const ys = (/** @type {string} */ arm) =>
      [...svg.matchAll(new RegExp(`data-arm="${arm}"[^>]*cy="([\\d.]+)"`, 'g'))].map((m) =>
        Number(m[1]),
      );
    // Rows sit at 34 and 96; a mark of radius 7.5 must stay on its side of the midpoint, 65.
    assert.equal(ys('with').length, 12);
    assert.ok(ys('with').every((y) => y + 7.5 < 65));
    assert.ok(ys('without').every((y) => y - 7.5 > 65));
  });

  it('draws an unrecognized error apart from an infrastructure error, with a legend entry', () => {
    const svg = dotPlot({
      name: 'alpha.behavior',
      delta: null,
      deltaAll: null,
      with: [],
      without: [],
      noOverlap: false,
      triggerFailures: 0,
      harnessFailures: 1,
      turnLimits: 0,
      runs: [
        { arm: 'with', score: 0, status: 'error' },
        { arm: 'with', score: 0, status: 'harness-failure' },
      ],
      problem: 'alpha.behavior: a run ended on an unrecognized error',
    });
    const shape = (/** @type {string} */ status) =>
      svg
        .match(new RegExp(`data-status="${status}"[^>]*d="([^"]+)"`))?.[1]
        .replaceAll(/[\d.-]+/g, 'n');
    assert.ok(shape('error'));
    assert.notEqual(shape('error'), shape('harness-failure'));
    const html = readFileSync(join(out, 'cells.html'), 'utf8');
    assert.match(html, /<ul class="legend"[^]*unrecognized error, fails the case[^]*<\/ul>/);
  });

  it('shows one column per history date and refuses a history point with no date', () => {
    const page = join(out, 'history.html');
    const args = [current, '--root', fixtures, '--out', page];
    assert.equal(
      run([...args, '--history', earlier, '--history', earlier, '--history', current]).code,
      0,
    );
    const html = readFileSync(page, 'utf8');
    assert.match(html, /<th>Skill<\/th><th>2026-11-29<\/th><th>2026-12-06<\/th><\/tr>/);
    const blank = put('blank.html', html.replace(/"date":"2026-12-06"/, '"date":""'));
    assert.equal(run([...args, '--history', blank]).code, 2);
    const undated = put('undated/result.json', { ...oneCase(behavior), startedAt: undefined });
    assert.equal(run([...args, '--history', dirname(undated)]).code, 2);
  });

  it('labels every problem and warning in words, not only in color', () => {
    const html = readFileSync(join(out, 'history.html'), 'utf8');
    const items = [...html.matchAll(/<li class="(problem|warning)">(.*?)<\/li>/g)];
    assert.ok(items.some((m) => m[1] === 'problem') && items.some((m) => m[1] === 'warning'));
    for (const [, kind, body] of items) {
      assert.match(
        body,
        kind === 'problem'
          ? /^<span[^>]*>✕<\/span> <b>Fails:<\/b>/
          : /^<span[^>]*>!<\/span> <b>Note:<\/b>/,
      );
    }
  });

  it('points to the result-wide problems when no skill fails', () => {
    const html = readFileSync(join(out, 'twice.html'), 'utf8');
    assert.match(
      html,
      /<p data-gate="fail">The gain gate fails: the result as a whole has the problems listed below\.<\/p>/,
    );
    assert.doesNotMatch(html, /0 skills/);
    assert.match(
      html,
      /<ul class="problems notes"><li class="problem">.*<b>Fails:<\/b> the run is partial \(alpha\.behavior appears more than once/,
    );
  });
});

describe('report-html: no absolute path reaches the page', () => {
  /** Matches a home folder on Linux, macOS or Windows. */
  const HOME_DIR = /\/home\/|\/Users\/|[A-Za-z]:\\Users\\/;

  it('shows the rail path relative to the repository root, or nothing outside it', () => {
    const root = join(out, 'repo');
    assert.equal(
      railPath(root, join(root, 'docs', 'benchmarks', '2026-12-06', 'BENCHMARK.html')),
      'docs/benchmarks/2026-12-06/BENCHMARK.html',
    );
    assert.equal(railPath(root, join(out, 'elsewhere', 'BENCHMARK.html')), '');
    assert.equal(railPath(root, join(`${root}-other`, 'BENCHMARK.html')), '');
  });

  it('replaces absolute paths in free text and keeps relative paths, links and commands', () => {
    assert.equal(redactPaths('read /home/someone/.cache/run/result.json'), 'read <path>');
    assert.equal(redactPaths('read C:\\Users\\someone\\run.json'), 'read <path>');
    assert.equal(redactPaths('see ~/notes/a.md'), 'see <path>');
    for (const kept of [
      'docs/benchmarks/2026-12-06/BENCHMARK.html',
      'https://fonts.googleapis.com/css2',
      '/atelier:release-train stable',
      '1/3 runs',
    ]) {
      assert.equal(redactPaths(kept), kept);
    }
  });

  it('renders a page with no absolute path or home folder, even from reports that hold them', () => {
    const leaky = `${homedir()}/.cache/bench/alpha/result.json`;
    const file = put('leaky/result.json', {
      ...oneCase(behavior),
      partial: true,
      partialReason: `cost ceiling hit while reading ${leaky} and /home/someone/run/trace.jsonl`,
    });
    const page = join(out, 'leaky', 'BENCHMARK.html');
    assert.equal(run([file, '--root', fixtures, '--out', page]).code, 0);
    const html = readFileSync(page, 'utf8');
    assert.match(html, /data-partial><span>Status<\/span> incomplete: cost ceiling hit/);
    assert.doesNotMatch(html, /<p class="path">/);
    assert.equal(html.includes(homedir()), false);
    assert.equal(html.includes(out), false);
    assert.equal(html.includes(fixtures), false);
    assert.doesNotMatch(html, HOME_DIR);
    assert.deepEqual(pathLeaks(html, fixtures), []);
  });

  it('refuses to write a page that still holds the home folder', () => {
    const found = pathLeaks(`<p>${homedir()}/x</p>`, fixtures);
    assert.deepEqual(found[0], {
      code: 'path-leak',
      message: `the page holds the absolute path ${homedir()}`,
    });
    for (const f of found) assert.equal(f.code, 'path-leak');
  });

  it('refuses any home-folder shape or file URL, whoever rendered the page', () => {
    for (const leak of [
      '/home/alice/run/result.json',
      '/Users/alice/run/result.json',
      'C:\\Users\\alice\\run.json',
      '~/notes/run.json',
      'file:///srv/run/result.json',
    ]) {
      const found = pathLeaks(`<p>${leak}</p>`, fixtures);
      assert.equal(found.length > 0, true, leak);
      for (const f of found) assert.equal(f.code, 'path-leak');
    }
    assert.deepEqual(
      pathLeaks('<p>docs/benchmarks/2026-12-06/BENCHMARK.html, 1/3 runs</p>', fixtures),
      [],
    );
  });

  it('redacts file URLs and home folders whose names hold spaces', () => {
    assert.equal(redactPaths('see file:///home/alice/run.json now'), 'see <path> now');
    assert.equal(redactPaths('read /Users/Alice Smith/Library/run.json then'), 'read <path> then');
    assert.equal(redactPaths('read C:\\Users\\Bob Jones\\run.json'), 'read <path>');
  });

  it('prints each blocked page check by its message and writes nothing', () => {
    // Every string is scrubbed, so point the home folder at a word the page holds.
    const home = process.env.HOME;
    process.env.HOME = 'benchmark';
    try {
      const file = put('blocked/result.json', oneCase(behavior));
      const page = join(out, 'blocked', 'BENCHMARK.html');
      const result = run([file, '--root', fixtures, '--out', page]);
      assert.equal(result.code, 1);
      assert.match(result.stdout, /FAIL page: the page holds the absolute path benchmark/);
      assert.doesNotMatch(result.stdout, /undefined/);
      assert.equal(existsSync(page), false);
    } finally {
      process.env.HOME = home;
    }
  });

  it('keeps prose after a home folder and redacts escaped forms', () => {
    assert.equal(
      redactPaths('see /home/alice is gone and more prose'),
      'see <path> is gone and more prose',
    );
    for (const escaped of [
      '\\/home\\/alice\\/run.json',
      '%2Fhome%2Falice%2Frun.json',
      '&#47;home&#47;alice',
      'C:\\\\Users\\\\bob\\\\run.json',
    ]) {
      assert.equal(redactPaths(escaped), '<path>', escaped);
    }
    assert.equal(redactPaths('https://github.com/users/x/y'), 'https://github.com/users/x/y');
  });

  it('flags bare, spaced and escaped home folders, but not a URL path', () => {
    for (const leak of [
      '/home/alice',
      '/home/Alice Smith/run',
      '\\/home\\/bob',
      '%2Fhome%2Fbob',
      '&#x2F;Users&#x2F;carol',
      'C:\\\\Users\\\\dan',
    ]) {
      assert.equal(pathLeaks(`<p>${leak}</p>`, fixtures).length > 0, true, leak);
    }
    assert.deepEqual(pathLeaks('<p>https://github.com/users/x/y</p>', fixtures), []);
  });

  it('scrubs every string field of the benchmark and the history', () => {
    const bench = {
      date: '2026-12-06',
      files: ['/home/alice/run/result.json'],
      models: ['/Users/alice/models/local'],
      versions: ['2.1.337 at /home/alice/bin'],
      runsPerCase: [3],
      cost: 0,
      partial: null,
      report: {
        ok: true,
        problems: [],
        skills: [
          {
            skill: '/home/alice/skill',
            verdict: /** @type {'helps'} */ ('helps'),
            ok: true,
            gain: 1,
            gainAll: 1,
            noiseBar: 0,
            runsPerArm: 3,
            signs: { gained: 1, tied: 0, lost: 0 },
            behavior: [],
            safety: [{ name: 'x /home/alice/case', passed: 3, runs: 3, marks: [], problem: null }],
            trigger: [],
            problems: [],
            warnings: ['see ~/notes/run.md'],
          },
        ],
      },
    };
    const text = JSON.stringify(scrubBench(bench));
    assert.doesNotMatch(text, /alice|~\//);
    const history = scrubHistory([
      { date: '2026-11-29', skills: [{ skill: '/home/alice/old', verdict: 'helps', gain: 1 }] },
    ]);
    assert.doesNotMatch(JSON.stringify(history), /alice/);
  });
});
