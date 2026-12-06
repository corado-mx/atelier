import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { checkPage } from '../../skills/design-doc/scripts/render.mjs';
import { findReports, main, readPageData } from '../../skills/skill-evals/scripts/report-html.mjs';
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
