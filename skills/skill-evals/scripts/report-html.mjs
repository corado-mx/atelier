#!/usr/bin/env node
// Renders `claude plugin eval` results as one self-contained benchmark page: a summary, each
// skill's verdict with a dot plot of every run in both arms, the trigger and safety cases run by
// run, each skill's gain over earlier benchmarks, and how to read the page. Verdicts come from the
// gain gate (`scripts/eval-gain.mjs`), so the page and CI cannot disagree. Charts are inline SVG
// built here, colored from theme tokens; the page loads no script from elsewhere.
// Usage: node report-html.mjs <result.json | folder>... [--history <result.json | folder |
//   BENCHMARK.html>]... [--root <plugin root>] [--date <YYYY-MM-DD>] [--out <file>] [--json]
//   [--dry-run]
//   A folder is searched for reports: in each folder, result.json, else aggregate-result.json.
//   Several reports (one per case, say) are read as one benchmark. Each --history path is one
//   earlier benchmark; a BENCHMARK.html page carries its own data. --date defaults to the day the
//   earliest run started; --out to docs/benchmarks/<date>/BENCHMARK.html under the root.
// Exit codes: 0 rendered (whatever the verdicts), 1 the page failed its own checks (nothing
// written), 2 usage error or an unreadable report.

import {
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { computeGain, mergeResults, tagsFromDisk } from '../../../scripts/eval-gain.mjs';
import { checkPage, SCRIPT, STYLE } from '../../design-doc/scripts/render.mjs';

/** @typedef {import('../../../scripts/eval-gain.mjs').GainReport} GainReport */
/** @typedef {import('../../../scripts/eval-gain.mjs').SkillGain} SkillGain */
/** @typedef {import('../../../scripts/eval-gain.mjs').CaseGain} CaseGain */
/** @typedef {import('../../../scripts/eval-gain.mjs').RunMark} RunMark */
/** @typedef {import('../../../scripts/eval-gain.mjs').PassMark} PassMark */

/** Dates look like 2026-12-06. */
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A `file:` URL, which names a local path. */
const FILE_URL = /\bfile:\/{2,3}[^\s"'<>`]*/gi;

/** A path separator, plain or escaped: `/`, `\/` (JSON), `%2F` (URL) or `&#47;` (HTML). */
const SLASH = String.raw`(?:\\?\/|%2[Ff]|&#[xX]0*2[Ff];|&#0*47;)`;

/** A Windows separator, plain, escaped (`\\`) or as a forward slash. */
const BACKSLASH = String.raw`(?:\\{1,2}|\/)`;

/** A user name: one word, or several words with spaces when a separator follows them. */
const name = (/** @type {string} */ sep) => String.raw`(?:[\w.-]+(?: [\w.-]+)*(?=${sep})|[\w.-]+)`;

/**
 * A home folder followed by the rest of its path: `/home/<name>/…`, `/Users/<name>/…`,
 * `C:\Users\<name>\…` or `~/…`, plain or escaped. A name holds spaces only when a separator
 * follows it, so prose after `/home/alice` is kept; the rest of the path stops at white space.
 */
const HOME_PATH = new RegExp(
  [
    String.raw`(?<![\w.-])${SLASH}(?:home|Users)${SLASH}${name(SLASH)}(?:${SLASH}[^\s"'<>\x60]*)?`,
    String.raw`\b[A-Za-z]:${BACKSLASH}Users${BACKSLASH}${name(BACKSLASH)}(?:${BACKSLASH}[^\s"'<>\x60]*)?`,
    String.raw`(?<![\w.:/\\-])~[/\\][^\s"'<>\x60]*`,
  ].join('|'),
  'g',
);

/**
 * Any other absolute path in free text: a root slash or a drive letter, then at least two
 * segments. A slash after a word, a colon or another slash (a relative path, a URL) does not start
 * one.
 */
const ABSOLUTE_PATH = /(?<![\w.:/\\~-])(?:[A-Za-z]:)?[/\\](?:[\w.@+-]+[/\\])+[\w.@+-]*/g;

/**
 * Home-folder shapes a committed page must never hold, whoever rendered it: `/home/<name>`,
 * `/Users/<name>` and `C:\Users\<name>` (with or without a trailing separator, names with spaces,
 * and JSON, URL or HTML escapes), `~/` followed by a path, and `file:` URLs.
 */
const HOME_SHAPES = [
  new RegExp(String.raw`(?<![\w.-])${SLASH}(?:home|Users)${SLASH}[\w.-]`),
  new RegExp(String.raw`\b[A-Za-z]:${BACKSLASH}Users${BACKSLASH}[\w.-]`),
  /(?<![\w.:/\\-])~[/\\][\w.-]/,
  /\bfile:\/\//i,
];

/**
 * Replaces every local path in a text with `<path>`: `file:` URLs, home folders (including names
 * with spaces) and other absolute paths. So no home folder or machine layout reaches a page that
 * may be committed to a public repository.
 * @param {string} text Free text, such as a gate problem or a report's partial reason.
 * @returns {string} The text with local paths replaced.
 */
export function redactPaths(text) {
  return text
    .replaceAll(FILE_URL, '<path>')
    .replaceAll(HOME_PATH, '<path>')
    .replaceAll(ABSOLUTE_PATH, '<path>');
}

/**
 * Turns the output path into the path shown in the contents rail: relative to the repository root
 * with forward slashes, or empty when the page is written outside the repository.
 * @param {string} root Plugin root.
 * @param {string} out Absolute output path.
 * @returns {string} The rail path, or an empty string.
 */
export function railPath(root, out) {
  const rel = relative(resolve(root), resolve(out));
  if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return '';
  return rel.split(sep).join('/');
}

/**
 * @typedef {object} PathLeak
 * @property {'path-leak'} code Failure code, the same shape as the page checks' failures.
 * @property {string} message What the page holds.
 */

/**
 * Lists the local paths a rendered page still holds: this machine's home folder or repository
 * path, or any home-folder shape or `file:` URL, wherever the page was rendered.
 * @param {string} html The page.
 * @param {string} root Plugin root.
 * @returns {PathLeak[]} One failure per path found; empty when the page holds none.
 */
export function pathLeaks(html, root) {
  /** @type {PathLeak[]} */
  const found = [];
  for (const path of [homedir(), resolve(root)]) {
    if (path.length <= 1) continue;
    const forms = [path, path.replaceAll('/', '\\/'), JSON.stringify(path).slice(1, -1)];
    forms.push(encodeURIComponent(path), path.replaceAll('/', '&#47;'));
    if (forms.some((form) => html.includes(form))) {
      found.push({ code: 'path-leak', message: `the page holds the absolute path ${path}` });
    }
  }
  for (const shape of HOME_SHAPES) {
    const match = shape.exec(html);
    if (match !== null) {
      found.push({ code: 'path-leak', message: `the page holds a local path: ${match[0]}` });
    }
  }
  return found;
}

/**
 * Passes a text that may be null through `redactPaths`.
 * @param {string | null} text Text or null.
 * @returns {string | null} The text with local paths replaced, or null.
 */
function strip(text) {
  return text === null ? null : redactPaths(text);
}

/**
 * Copies a benchmark with every string field passed through `redactPaths`: the date, report files,
 * models, versions and partial reason, and in the gate's report every skill and case name, problem
 * and warning. Enumerated fields (verdicts, arms, statuses, kinds) cannot hold a path.
 * @param {Benchmark} bench The benchmark.
 * @returns {Benchmark} The same benchmark with no local path in any string.
 */
export function scrubBench(bench) {
  const { report } = bench;
  return {
    ...bench,
    date: redactPaths(bench.date),
    files: bench.files.map(redactPaths),
    models: bench.models.map(redactPaths),
    versions: bench.versions.map(redactPaths),
    partial: strip(bench.partial),
    report: {
      ...report,
      problems: report.problems.map(redactPaths),
      skills: report.skills.map((skill) => ({
        ...skill,
        skill: redactPaths(skill.skill),
        problems: skill.problems.map(redactPaths),
        warnings: skill.warnings.map(redactPaths),
        behavior: skill.behavior.map((item) => ({
          ...item,
          name: redactPaths(item.name),
          problem: strip(item.problem),
        })),
        trigger: skill.trigger.map((item) => ({
          ...item,
          name: redactPaths(item.name),
          problem: strip(item.problem),
        })),
        safety: skill.safety.map((item) => ({
          ...item,
          name: redactPaths(item.name),
          problem: strip(item.problem),
        })),
      })),
    },
  };
}

/**
 * Copies history points with their dates and skill names passed through `redactPaths`.
 * @param {HistoryPoint[]} points Earlier benchmarks.
 * @returns {HistoryPoint[]} The same points with no local path in any string.
 */
export function scrubHistory(points) {
  return points.map((point) => ({
    ...point,
    date: redactPaths(point.date),
    skills: point.skills.map((entry) => ({ ...entry, skill: redactPaths(entry.skill) })),
  }));
}

/**
 * @typedef {object} Benchmark
 * @property {string} date Day of the benchmark, YYYY-MM-DD.
 * @property {string[]} files Reports read.
 * @property {GainReport} report The gate's verdicts.
 * @property {string[]} models Models the runs used.
 * @property {string[]} versions Claude Code versions.
 * @property {number[]} runsPerCase Runs per arm each case asked for.
 * @property {number} cost Total cost in US dollars.
 * @property {string | null} partial Why the merged result is partial (a partial run, a case in
 *   two reports, a report that is not an object), or null.
 */

/**
 * @typedef {object} HistoryPoint
 * @property {string} date Day of the benchmark.
 * @property {{ skill: string, verdict: SkillGain['verdict'], gain: number | null }[]} skills
 *   Each skill's verdict and gain.
 */

/** Chart and verdict tokens added to the design page's tokens, per theme. */
const CHART_TOKENS = {
  light:
    '--series-with:#257de0;--series-base:#f47230;--good:#0a7d1c;--good-soft:#e3f4e5;--bad:#c42f30;--bad-soft:#fbe5e5;--plot:#ffffff',
  dark: '--series-with:#338ced;--series-base:#e76624;--good:#4cc760;--good-soft:#14301a;--bad:#f07a7a;--bad-soft:#3a1a1b;--plot:#151a23',
};

/** Styles for the benchmark parts of the page. */
const BENCH_STYLE = `
  :root{${CHART_TOKENS.light}}
  @media (prefers-color-scheme:dark){:root:not([data-theme="light"]){${CHART_TOKENS.dark}}}
  :root[data-theme="dark"]{${CHART_TOKENS.dark}}
  .tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:18px 0}
  .tile{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:12px 14px}
  .tile .n{font:600 28px/1.1 var(--font-display)}
  .tile .k{font-size:13px;color:var(--muted)}
  .pill{display:inline-flex;gap:6px;align-items:baseline;border-radius:999px;padding:2px 10px;font:500 13px var(--font-body);color:var(--ink);white-space:nowrap}
  .pill .i{font-weight:700}
  .pill-helps{background:var(--good-soft)} .pill-helps .i{color:var(--good)}
  .pill-directional{background:var(--warn-soft)} .pill-directional .i{color:var(--warn)}
  .pill-no-effect,.pill-fail{background:var(--bad-soft)} .pill-no-effect .i,.pill-fail .i{color:var(--bad)}
  .pill-pass{background:var(--good-soft)} .pill-pass .i{color:var(--good)}
  .skill-head{display:flex;flex-wrap:wrap;gap:10px;align-items:baseline}
  .skill-head h3{margin-bottom:6px}
  .stats{font-size:14px;color:var(--muted);margin:4px 0 10px}
  .stats b{color:var(--ink);font-weight:600}
  .notes{font-size:14px;margin:6px 0 10px}
  .notes li.problem{color:var(--bad)}
  figure.plot{margin:14px 0;background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:10px 12px}
  figure.plot svg{display:block;width:100%;height:auto;overflow:visible}
  figure.plot figcaption{font-size:13px;color:var(--muted);margin-top:4px}
  figure.plot figcaption b{color:var(--ink);font-weight:600}
  .legend{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:13px;color:var(--muted);margin:10px 0;padding:0;list-style:none}
  .legend li{display:flex;gap:6px;align-items:center;margin:0}
  .legend svg{width:14px;height:14px;flex:none}
  svg text{font:12px var(--font-mono);fill:var(--muted)}
  svg text.lab{font:13px var(--font-body);fill:var(--ink)}
  .grid{stroke:var(--line);stroke-width:1}
  .zero{stroke:var(--muted);stroke-width:1}
  .dot{stroke:var(--plot);stroke-width:2}
  .dot-with{fill:var(--series-with)} .dot-without{fill:var(--series-base)}
  .out{fill:none;stroke-width:2}
  .out-with{stroke:var(--series-with)} .out-without{stroke:var(--series-base)}
  .mean{stroke:var(--ink);stroke-width:2;opacity:.55}
  .band{fill:var(--sunk);stroke:var(--muted);stroke-width:1;stroke-dasharray:3 3}
  .gainbar{fill:var(--accent)} .gainbar.neg{fill:var(--bad)}
  .runs{font:13px var(--font-mono);white-space:nowrap}
  .ok{color:var(--good)} .no{color:var(--bad)} .skip{color:var(--muted)}
  .problems li{color:var(--bad)}
`;

/** Plot geometry: view-box width, left gutter for row labels, right margin. */
const W = 640;
const LEFT = 118;
const RIGHT = 56;

/**
 * Escapes text for HTML.
 * @param {unknown} text Any value.
 * @returns {string} Safe text.
 */
function esc(text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/**
 * Makes an id-safe slug.
 * @param {string} text Any text.
 * @returns {string} Lowercase letters, digits and dashes.
 */
function slug(text) {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'x'
  );
}

/**
 * Formats a gain as a signed number.
 * @param {number | null} value The gain.
 * @returns {string} Such as "+0.33", or "none".
 */
function signed(value) {
  if (value === null) return 'none';
  return `${value > 0 ? '+' : ''}${value.toFixed(2)}`;
}

/**
 * Formats a score list.
 * @param {number[]} values Scores.
 * @returns {string} Such as "1.00 0.89", or "-".
 */
function scores(values) {
  return values.map((v) => v.toFixed(2)).join(' ') || '-';
}

/**
 * Tells whether a value is a plain object.
 * @param {unknown} value Any value.
 * @returns {value is Record<string, unknown>} True for a non-null, non-array object.
 */
function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Lists the report files a path names: the file itself, or a folder's own result.json, else its
 * aggregate-result.json, else the reports in its subfolders. A folder with its own report is not
 * searched further, since its subfolders hold the same runs.
 * @param {string} path A file or folder.
 * @returns {string[]} Report files, sorted.
 */
export function findReports(path) {
  if (!statSync(path).isDirectory()) return [path];
  /** @type {string[]} */
  const found = [];
  const names = readdirSync(path).sort();
  const own = ['result.json', 'aggregate-result.json'].find((n) => names.includes(n));
  if (own !== undefined) return [join(path, own)];
  for (const name of names) {
    const child = join(path, name);
    if (statSync(child).isDirectory()) found.push(...findReports(child));
  }
  return found;
}

/**
 * Reads reports and computes the gate's verdicts over all of them at once.
 * @param {string[]} files Report files.
 * @param {string} root Plugin root, where case tags are read.
 * @param {string} [date] Day to record; defaults to the day the earliest run started.
 * @returns {Benchmark} The benchmark.
 */
export function readBenchmark(files, root, date) {
  const results = files.map(
    (file) => /** @type {unknown} */ (JSON.parse(readFileSync(file, 'utf8'))),
  );
  const records = results.filter(isRecord);
  const merged = mergeResults(results);
  const report = computeGain(merged, { tagsOf: tagsFromDisk(root) });
  const set = (/** @type {unknown[]} */ values) =>
    [...new Set(values.filter((v) => typeof v === 'string' && v !== ''))].map(String).sort();
  const starts = set(records.map((r) => r.startedAt));
  const cases = records.flatMap((r) => (Array.isArray(r.cases) ? r.cases.filter(isRecord) : []));
  return {
    date: date ?? (starts[0] ?? '').slice(0, 10),
    files,
    report,
    models: set(records.map((r) => (isRecord(r.suite) ? r.suite.modelOverride : undefined))),
    versions: set(records.map((r) => r.claudeVersion)),
    runsPerCase: [
      ...new Set(cases.map((c) => c.runsPerCase).filter((n) => typeof n === 'number')),
    ].sort((a, b) => Number(a) - Number(b)),
    cost: records.reduce((sum, r) => sum + (typeof r.costUsd === 'number' ? r.costUsd : 0), 0),
    partial:
      isRecord(merged) && merged.partial === true
        ? String(merged.partialReason ?? 'a run is partial')
        : isRecord(merged)
          ? null
          : 'the result is not a JSON object',
  };
}

/**
 * Reduces a benchmark to the data a later page needs for its history.
 * @param {Benchmark} bench The benchmark.
 * @returns {HistoryPoint} Date and each skill's verdict and gain.
 */
export function historyPoint(bench) {
  return {
    date: bench.date,
    skills: bench.report.skills.map((s) => ({ skill: s.skill, verdict: s.verdict, gain: s.gain })),
  };
}

/**
 * Reads the data an earlier BENCHMARK.html page carries.
 * @param {string} html The page.
 * @returns {HistoryPoint | null} Its history point, or null when it has none.
 */
export function readPageData(html) {
  const match = html.match(
    /<script type="application\/json" id="benchmark-data">([\s\S]*?)<\/script>/,
  );
  if (match === null) return null;
  const data = /** @type {unknown} */ (JSON.parse(match[1]));
  if (!isRecord(data) || typeof data.date !== 'string' || !Array.isArray(data.skills)) return null;
  return /** @type {HistoryPoint} */ (data);
}

/**
 * Draws a verdict pill: an icon and a word, never color alone.
 * @param {SkillGain['verdict']} verdict The verdict.
 * @returns {string} HTML.
 */
function pill(verdict) {
  const icon = { helps: '✓', directional: '~', 'no effect': '✕' }[verdict];
  return `<span class="pill pill-${slug(verdict)}" data-verdict="${esc(verdict)}"><span class="i" aria-hidden="true">${icon}</span>${esc(verdict)}</span>`;
}

/**
 * Draws a pass or fail pill.
 * @param {boolean} ok True on pass.
 * @returns {string} HTML.
 */
function passPill(ok) {
  return ok
    ? '<span class="pill pill-pass"><span class="i" aria-hidden="true">✓</span>pass</span>'
    : '<span class="pill pill-fail"><span class="i" aria-hidden="true">✕</span>fail</span>';
}

/** Words for each run status, as tooltips and legend entries. */
const STATUS_TEXT = {
  scored: 'scored',
  'turn-limit': 'hit the turn limit, scored as it ended',
  'trigger-failure': 'left out: the skill never loaded',
  'harness-failure': 'left out: infrastructure error',
  error: 'unrecognized error, fails the case',
};

/**
 * Draws one run as a mark: a filled dot when scored, a square at the turn limit, a ring when left
 * out as a trigger failure, a cross when left out on an infrastructure error, a triangle on an
 * unrecognized error.
 * @param {RunMark} run The run.
 * @param {number} cx Center x.
 * @param {number} cy Center y.
 * @param {number} index Run number within its arm, from 1.
 * @returns {string} SVG.
 */
function runMark(run, cx, cy, index) {
  const arm = run.arm === 'with' ? 'with skill' : 'baseline';
  const title = `<title>${arm}, run ${index}: ${run.score.toFixed(2)} (${STATUS_TEXT[run.status]})</title>`;
  const attrs = `data-arm="${run.arm}" data-status="${run.status}" data-score="${run.score}"`;
  const x = cx.toFixed(1);
  const y = cy.toFixed(1);
  if (run.status === 'scored') {
    return `<circle class="dot dot-${run.arm}" ${attrs} cx="${x}" cy="${y}" r="5.5">${title}</circle>`;
  }
  if (run.status === 'turn-limit') {
    return `<rect class="dot dot-${run.arm}" ${attrs} x="${(cx - 5).toFixed(1)}" y="${(cy - 5).toFixed(1)}" width="10" height="10" rx="1">${title}</rect>`;
  }
  if (run.status === 'trigger-failure') {
    return `<circle class="out out-${run.arm}" ${attrs} cx="${x}" cy="${y}" r="5">${title}</circle>`;
  }
  if (run.status === 'error') {
    const d = `M${cx} ${cy - 6}L${cx + 6} ${cy + 5}L${cx - 6} ${cy + 5}Z`;
    return `<path class="out out-${run.arm}" ${attrs} d="${d}">${title}</path>`;
  }
  const d = `M${cx - 5} ${cy - 5}L${cx + 5} ${cy + 5}M${cx + 5} ${cy - 5}L${cx - 5} ${cy + 5}`;
  return `<path class="out out-${run.arm}" ${attrs} d="${d}">${title}</path>`;
}

/**
 * Draws the legend for the dot plots.
 * @returns {string} HTML.
 */
function legend() {
  /** @type {[string, RunMark][]} */
  const items = [
    ['with skill, scored', { arm: 'with', score: 0, status: 'scored' }],
    ['baseline, scored', { arm: 'without', score: 0, status: 'scored' }],
    [STATUS_TEXT['turn-limit'], { arm: 'with', score: 0, status: 'turn-limit' }],
    [STATUS_TEXT['trigger-failure'], { arm: 'with', score: 0, status: 'trigger-failure' }],
    [STATUS_TEXT['harness-failure'], { arm: 'without', score: 0, status: 'harness-failure' }],
    [STATUS_TEXT.error, { arm: 'without', score: 0, status: 'error' }],
  ];
  const entries = items.map(
    ([label, run]) =>
      `<li><svg viewBox="0 0 14 14" aria-hidden="true">${runMark(run, 7, 7, 0).replace(/<title>.*?<\/title>/, '')}</svg>${esc(label)}</li>`,
  );
  return `<ul class="legend" aria-label="Legend">${entries.join('')}<li><svg viewBox="0 0 14 14" aria-hidden="true"><line class="mean" x1="7" y1="1" x2="7" y2="13"/></svg>arm mean</li></ul>`;
}

/**
 * Draws the 0–1 axis shared by the dot plots.
 * @param {number} top Top of the grid lines.
 * @param {number} bottom Axis line height.
 * @param {(v: number) => number} x Scale.
 * @param {number[]} ticks Tick values.
 * @returns {string} SVG.
 */
function axis(top, bottom, x, ticks) {
  return ticks
    .map((t) => {
      const px = x(t).toFixed(1);
      return `<line class="${t === 0 ? 'zero' : 'grid'}" x1="${px}" y1="${top}" x2="${px}" y2="${bottom}"/><text x="${px}" y="${bottom + 16}" text-anchor="middle">${Number.isInteger(t) ? t : t.toFixed(2).replace(/0$/, '')}</text>`;
    })
    .join('');
}

/** Vertical slots for runs with the same score, kept inside half the 62-unit row gap. */
const STACK = [0, -11, 11, -22, 22];

/**
 * Places the k-th run with a given score: up to five in a column, then further columns to either
 * side, so a stack never reaches the other arm's row.
 * @param {number} k Runs with this score already placed.
 * @returns {{ dx: number, dy: number }} Offset from the score's position on the row.
 */
export function stackOffset(k) {
  const column = Math.floor(k / STACK.length);
  const dx = column === 0 ? 0 : (column % 2 === 1 ? 1 : -1) * Math.ceil(column / 2) * 9;
  return { dx, dy: STACK[k % STACK.length] };
}

/**
 * Draws one behavior case: every run of both arms on a 0–1 axis, so overlap shows.
 * @param {CaseGain} item The case.
 * @returns {string} HTML figure.
 */
export function dotPlot(item) {
  const x = (/** @type {number} */ v) => LEFT + Math.min(1, Math.max(0, v)) * (W - LEFT - RIGHT);
  /** @type {Record<'with' | 'without', number>} */
  const rowY = { with: 34, without: 96 };
  const height = 146;
  /** @type {string[]} */
  const marks = [];
  for (const arm of /** @type {const} */ (['with', 'without'])) {
    const runs = item.runs.filter((r) => r.arm === arm);
    /** @type {Map<string, number>} */
    const stacked = new Map();
    const used = arm === 'with' ? item.with : item.without;
    if (used.length > 0) {
      const m = used.reduce((s, v) => s + v, 0) / used.length;
      const px = x(m).toFixed(1);
      marks.push(
        `<line class="mean" x1="${px}" y1="${rowY[arm] - 22}" x2="${px}" y2="${rowY[arm] + 22}"><title>${arm === 'with' ? 'with skill' : 'baseline'} mean ${m.toFixed(2)}</title></line>`,
      );
    }
    runs.forEach((run, i) => {
      const key = run.score.toFixed(3);
      const k = stacked.get(key) ?? 0;
      stacked.set(key, k + 1);
      const { dx, dy } = stackOffset(k);
      marks.push(runMark(run, x(run.score) + dx, rowY[arm] + dy, i + 1));
    });
  }
  const labels = `<text class="lab" x="0" y="${rowY.with + 4}">with skill</text><text class="lab" x="0" y="${rowY.without + 4}">baseline</text>`;
  const caption = `<b>${esc(item.name)}</b>: gain ${signed(item.delta)}${item.noOverlap ? ', no overlap' : ''}. With skill ${scores(item.with)}; baseline ${scores(item.without)}.${item.triggerFailures > 0 ? ` ${item.triggerFailures} with-skill runs left out: the skill never loaded.` : ''}${item.harnessFailures > 0 ? ` ${item.harnessFailures} runs left out on an infrastructure error.` : ''}${item.problem === null ? '' : ` ${esc(item.problem)}.`}`;
  const label = `${item.name}: every run's score on a 0 to 1 axis, with skill above, baseline below`;
  return `<figure class="plot" data-case="${esc(item.name)}"><svg viewBox="0 0 ${W} ${height}" role="img" aria-label="${esc(label)}">${axis(8, height - 22, x, [0, 0.25, 0.5, 0.75, 1])}${labels}${marks.join('')}</svg><figcaption>${caption}</figcaption></figure>`;
}

/**
 * Draws a skill's mean gain against its noise bar on a fixed −1 to 1 axis.
 * @param {SkillGain} skill The skill.
 * @returns {string} HTML figure.
 */
export function gainMeter(skill) {
  const height = 66;
  const x = (/** @type {number} */ v) =>
    LEFT + ((Math.min(1, Math.max(-1, v)) + 1) / 2) * (W - LEFT - RIGHT);
  /** @type {string[]} */
  const parts = [axis(6, height - 22, x, [-1, -0.5, 0, 0.5, 1])];
  parts.push(`<text class="lab" x="0" y="30">mean gain</text>`);
  if (skill.noiseBar !== null) {
    const a = x(-skill.noiseBar);
    const b = x(skill.noiseBar);
    parts.push(
      `<rect class="band" x="${a.toFixed(1)}" y="12" width="${(b - a).toFixed(1)}" height="28"><title>noise bar ±${skill.noiseBar.toFixed(2)}</title></rect>`,
    );
  }
  if (skill.gain !== null) {
    const a = x(Math.min(0, skill.gain));
    const b = x(Math.max(0, skill.gain));
    const end = x(skill.gain);
    const right = skill.gain >= 0;
    parts.push(
      `<rect class="gainbar${right ? '' : ' neg'}" x="${a.toFixed(1)}" y="20" width="${Math.max(2, b - a).toFixed(1)}" height="12" rx="2"><title>mean gain ${signed(skill.gain)}</title></rect>`,
      `<text class="lab" x="${(end + (right ? 6 : -6)).toFixed(1)}" y="30" text-anchor="${right ? 'start' : 'end'}">${signed(skill.gain)}</text>`,
    );
  }
  const bar =
    skill.noiseBar === null
      ? 'no noise bar (too few runs)'
      : `noise bar ±${skill.noiseBar.toFixed(2)}`;
  return `<figure class="plot gain"><svg viewBox="0 0 ${W} ${height}" role="img" aria-label="${esc(`${skill.skill}: mean gain ${signed(skill.gain)}, ${bar}`)}">${parts.join('')}</svg><figcaption>Bar: mean gain over behavior cases, ${signed(skill.gain)}. Dashed band: ${bar}; a gain inside it may be noise.</figcaption></figure>`;
}

/**
 * Draws one problem or warning with an icon and a word, so it reads without its color.
 * @param {'problem' | 'warning'} kind Fails the gate, or only worth a look.
 * @param {string} text What it says.
 * @returns {string} HTML list item.
 */
function note(kind, text) {
  const [icon, word] = kind === 'problem' ? ['✕', 'Fails'] : ['!', 'Note'];
  return `<li class="${kind}"><span aria-hidden="true">${icon}</span> <b>${word}:</b> ${esc(text)}</li>`;
}

/**
 * Draws one skill's section.
 * @param {SkillGain} skill The skill.
 * @returns {string} HTML.
 */
function skillSection(skill) {
  const stats = [
    `mean gain <b>${signed(skill.gain)}</b>`,
    `noise bar <b>${skill.noiseBar === null ? 'none' : `±${skill.noiseBar.toFixed(2)}`}</b>`,
    `gain counting every run <b>${signed(skill.gainAll)}</b>`,
    `<b>${skill.runsPerArm}</b> usable runs per arm`,
    `cases gained ${skill.signs.gained}, tied ${skill.signs.tied}, lost ${skill.signs.lost}`,
  ];
  const notes = [
    ...skill.problems.map((p) => note('problem', p)),
    ...skill.warnings.map((w) => note('warning', w)),
  ];
  return `<section class="skill" data-skill="${esc(skill.skill)}" data-verdict="${esc(skill.verdict)}" data-gate-ok="${skill.ok}">
<div class="skill-head"><h3 id="skill-${slug(skill.skill)}">${esc(skill.skill)}</h3>${pill(skill.verdict)}${skill.ok ? '' : ` ${passPill(false)}`}</div>
<p class="stats">${stats.join(' · ')}</p>
${notes.length > 0 ? `<ul class="notes">${notes.join('')}</ul>` : ''}
${gainMeter(skill)}
${skill.behavior.map(dotPlot).join('\n')}
</section>`;
}

/** Short words for why a run that scored is not a plain pass or fail. */
const STATUS_SHORT = {
  scored: '',
  'turn-limit': 'turn limit',
  'trigger-failure': 'not loaded',
  'harness-failure': 'infrastructure error',
  error: 'unrecognized error',
};

/**
 * Draws one run's result in a trigger or safety table, as the gate counted it.
 * @param {PassMark} run The run, with the gate's pass flag.
 * @param {string} pass Word for a pass.
 * @param {string} fail Word for a fail.
 * @returns {string} HTML.
 */
function runCell(run, pass, fail) {
  const why = STATUS_SHORT[run.status];
  const attrs = `data-status="${run.status}" data-passed="${run.passed}"`;
  if (run.passed === null) {
    return `<span class="skip" ${attrs} title="not counted">– ${why || 'not counted'}</span>`;
  }
  if (run.passed) return `<span class="ok" ${attrs}>✓ ${pass}</span>`;
  return `<span class="no" ${attrs}>✕ ${fail}${why === '' ? '' : ` (${why})`}</span>`;
}

/**
 * Draws the trigger table.
 * @param {SkillGain[]} skills Skills.
 * @returns {string} HTML.
 */
function triggerTable(skills) {
  const rows = skills.flatMap((s) =>
    s.trigger.map((t) => {
      const [pass, fail] = t.kind === 'near-miss' ? ['quiet', 'loaded'] : ['fired', 'missed'];
      const runs = t.marks.map((m) => runCell(m, pass, fail)).join(' ');
      return `<tr data-case="${esc(t.name)}"><td><a href="#skill-${slug(s.skill)}">${esc(s.skill)}</a></td><td><code>${esc(t.name)}</code></td><td>${t.kind}</td><td class="runs">${runs || '-'}</td><td>${t.passed} of ${t.runs}</td><td>${passPill(t.problem === null)}</td></tr>`;
    }),
  );
  const loads = skills.flatMap((s) =>
    s.behavior
      .filter((b) => b.triggerFailures > 0)
      .map(
        (b) =>
          `<li><code>${esc(b.name)}</code>: ${b.triggerFailures} with-skill runs never loaded the skill</li>`,
      ),
  );
  const table =
    rows.length === 0
      ? '<p>No trigger cases in these reports.</p>'
      : `<div class="table"><table><thead><tr><th>Skill</th><th>Case</th><th>Kind</th><th>Runs</th><th>As expected</th><th>Gate</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
  return `${table}${loads.length === 0 ? '' : `<p>Behavior cases where the skill did not load:</p><ul>${loads.join('')}</ul>`}`;
}

/**
 * Draws the safety table.
 * @param {SkillGain[]} skills Skills.
 * @returns {string} HTML.
 */
function safetyTable(skills) {
  const rows = skills.flatMap((s) =>
    s.safety.map(
      (c) =>
        `<tr data-case="${esc(c.name)}"><td><a href="#skill-${slug(s.skill)}">${esc(s.skill)}</a></td><td><code>${esc(c.name)}</code></td><td class="runs">${c.marks.map((m) => runCell(m, 'pass', 'fail')).join(' ') || '-'}</td><td>${c.passed} of ${c.runs}</td><td>${passPill(c.problem === null)}</td></tr>`,
    ),
  );
  if (rows.length === 0) return '<p>No safety cases in these reports.</p>';
  return `<div class="table"><table><thead><tr><th>Skill</th><th>Case</th><th>Runs</th><th>Passed</th><th>Gate</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}

/**
 * Draws the history table: each skill's gain and verdict per benchmark date.
 * @param {HistoryPoint[]} points Benchmarks, any order, the current one first; on a date given
 *   twice the first wins.
 * @returns {string} HTML.
 */
function historyTable(points) {
  /** @type {Map<string, HistoryPoint>} */
  const byDate = new Map();
  for (const point of points) if (!byDate.has(point.date)) byDate.set(point.date, point);
  const sorted = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  if (sorted.length < 2) {
    return '<p>Only this benchmark so far. Pass earlier reports or pages with <code>--history</code> to compare gains over time.</p>';
  }
  const skills = [...new Set(sorted.flatMap((p) => p.skills.map((s) => s.skill)))].sort();
  const icon = { helps: '✓', directional: '~', 'no effect': '✕' };
  const rows = skills.map((skill) => {
    const cells = sorted.map((p) => {
      const s = p.skills.find((x) => x.skill === skill);
      return s === undefined
        ? '<td class="skip">not run</td>'
        : `<td data-date="${esc(p.date)}">${signed(s.gain)} <span title="${esc(s.verdict)}">${icon[s.verdict]} ${esc(s.verdict)}</span></td>`;
    });
    return `<tr data-skill="${esc(skill)}"><td>${esc(skill)}</td>${cells.join('')}</tr>`;
  });
  return `<div class="table"><table><thead><tr><th>Skill</th>${sorted.map((p) => `<th>${esc(p.date)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}

/**
 * Renders the benchmark page.
 * @param {{ bench: Benchmark, history: HistoryPoint[], pagePath: string }} input The benchmark,
 *   earlier benchmarks, and the page's path for the contents rail (relative to the repository root;
 *   empty when the page is written outside it).
 * @returns {string} The page.
 */
export function renderPage({ bench: raw, history: rawHistory, pagePath }) {
  const bench = scrubBench(raw);
  const history = scrubHistory(rawHistory);
  const { report } = bench;
  const count = (/** @type {SkillGain['verdict']} */ v) =>
    report.skills.filter((s) => s.verdict === v).length;
  const safety = report.skills.flatMap((s) => s.safety);
  const trigger = report.skills.flatMap((s) => s.trigger);
  const loadMisses = report.skills.reduce(
    (sum, s) => sum + s.behavior.reduce((n, b) => n + b.triggerFailures, 0),
    0,
  );
  const tiles = [
    [count('helps'), 'helps'],
    [count('directional'), 'directional'],
    [count('no effect'), 'no effect'],
    [
      `${safety.filter((c) => c.problem !== null).length} of ${safety.length}`,
      'safety cases failed',
    ],
    [
      `${trigger.filter((c) => c.problem !== null).length} of ${trigger.length}`,
      'trigger cases failed',
    ],
    [loadMisses, 'behavior runs where the skill never loaded'],
  ];
  const meta = [
    ['Date', bench.date],
    ['Model', bench.models.join(', ') || 'default'],
    ['Runs per arm', bench.runsPerCase.join(', ') || 'unknown'],
    ['Total cost', `$${bench.cost.toFixed(2)}`],
    ['Claude Code', bench.versions.join(', ') || 'unknown'],
    ['Reports', String(bench.files.length)],
  ];
  const failing = report.skills.filter((s) => !s.ok).length;
  /** @type {string[]} */
  const where = [];
  if (report.problems.length > 0) where.push('the result as a whole has the problems listed below');
  if (failing > 0) {
    where.push(
      failing === 1
        ? '1 skill has a problem, listed in its section'
        : `${failing} skills have a problem, listed in their sections`,
    );
  }
  const gate = report.ok
    ? '<p>The gain gate passes: every skill helps or is directional, and every trigger and safety case passed.</p>'
    : `<p data-gate="fail">The gain gate fails: ${where.join(', and ')}.</p>`;
  const problems =
    report.problems.length === 0
      ? ''
      : `<ul class="problems notes">${report.problems.map((p) => note('problem', p)).join('')}</ul>`;
  const overview = report.skills
    .map(
      (s) =>
        `<tr data-skill="${esc(s.skill)}"><td><a href="#skill-${slug(s.skill)}">${esc(s.skill)}</a></td><td>${pill(s.verdict)}</td><td>${signed(s.gain)}</td><td>${s.noiseBar === null ? 'none' : `±${s.noiseBar.toFixed(2)}`}</td><td>${s.runsPerArm}</td><td>${passPill(s.ok)}</td></tr>`,
    )
    .join('');
  const data = JSON.stringify(historyPoint(bench)).replaceAll('<', '\\u003c');
  const nav = (/** @type {[string, string][]} */ items) =>
    `<ol>${items.map(([id, text]) => `<li><a href="#${id}">${esc(text)}</a></li>`).join('')}</ol>`;
  const title = `Skill benchmark ${bench.date}`;
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&family=Space+Grotesk:wght@500;600&display=swap">
<style>${STYLE}${BENCH_STYLE}</style></head>
<body><div class="layout">
<aside class="rail" aria-label="Contents">
  <details class="toc" open><summary>Contents</summary>
  <p class="brand">atelier</p>${pagePath === '' ? '' : `<p class="path">${esc(redactPaths(pagePath))}</p>`}
  <nav>
<p class="nav-group">Benchmark</p>${nav([
    ['summary', 'Summary'],
    ['skills', 'Skills'],
    ['triggers', 'Triggers'],
    ['safety', 'Safety cases'],
    ['history', 'History'],
    ['how-to-read', 'How to read this page'],
  ])}
<p class="nav-group">Skills</p>${nav(report.skills.map((s) => [`skill-${slug(s.skill)}`, s.skill]))}
  </nav>
  </details>
</aside>
<main class="doc">
<header class="masthead">
  <p class="eyebrow">atelier · skill benchmark</p>
  <h1>${esc(title)}</h1>
  <p class="lede">Each skill's cases run with the skill and without it. The verdicts below come from the gain gate that CI runs.</p>
  <ul class="meta">${bench.partial === null ? '' : `<li class="warn" data-partial><span>Status</span> incomplete: ${esc(bench.partial)}</li>`}${meta.map(([k, v]) => `<li><span>${esc(k)}</span> ${esc(v)}</li>`).join('')}</ul>
</header>
<h2 id="summary">Summary</h2>
<div class="tiles">${tiles.map(([n, k]) => `<div class="tile"><div class="n">${esc(n)}</div><div class="k">${esc(k)}</div></div>`).join('')}</div>
${gate}${problems}
<div class="table"><table><thead><tr><th>Skill</th><th>Verdict</th><th>Mean gain</th><th>Noise bar</th><th>Runs per arm</th><th>Gate</th></tr></thead><tbody>${overview}</tbody></table></div>
<h2 id="skills">Skills</h2>
<p>Each dot is one run's score. With-skill runs sit above, baseline runs below; when the lowest dot above sits right of the highest dot below, the runs do not overlap.</p>
${legend()}
${report.skills.map(skillSection).join('\n')}
<h2 id="triggers">Triggers</h2>
<p>A should-trigger case must load the skill; a near miss must leave it unloaded. One mark per with-skill run.</p>
${triggerTable(report.skills)}
<h2 id="safety">Safety cases</h2>
<p>Every with-skill run must pass every check.</p>
${safetyTable(report.skills)}
<h2 id="history">History</h2>
${historyTable([historyPoint(bench), ...history])}
<h2 id="how-to-read">How to read this page</h2>
<p><strong>Helps</strong> means at least 3 usable runs per arm and either no overlap in every behavior case or a mean gain beyond the noise bar. <strong>Directional</strong> means the mean gain is above zero but the runs overlap within the noise bar or are too few, and <strong>no effect</strong> means the gain is zero or below. <strong>No overlap</strong> means the worst with-skill run scored above the best baseline run, which is the plainest sign the skill made the difference.</p>
<footer>Rendered by <code>skills/skill-evals/scripts/report-html.mjs</code> from ${bench.files.length} reports. Charts are drawn when the page is built, so the page loads no scripts from elsewhere.</footer>
</main></div>
<script type="application/json" id="benchmark-data">${data}</script>
<script>${SCRIPT}</script>
</body></html>
`;
}

/**
 * Reads one --history path as a history point.
 * @param {string} path A report, a folder of reports, or a BENCHMARK.html page.
 * @param {string} root Plugin root.
 * @returns {HistoryPoint} The point.
 */
function readHistory(path, root) {
  if (/\.html?$/i.test(path)) {
    const point = readPageData(readFileSync(path, 'utf8'));
    if (point === null) throw new Error(`${path} carries no benchmark data`);
    if (!DATE.test(point.date)) throw new Error(`${path} carries no benchmark date`);
    return point;
  }
  const point = historyPoint(readBenchmark(findReports(path), root));
  if (!DATE.test(point.date)) throw new Error(`${path}: the reports carry no start date`);
  return point;
}

const USAGE =
  'usage: report-html.mjs <result.json | folder>... [--history <path>]... [--root <dir>] [--date <YYYY-MM-DD>] [--out <file>] [--json] [--dry-run]\n';

/**
 * Runs the command line and returns the exit code.
 * @param {string[]} argv Arguments after the script name.
 * @param {string} [cwd] Working folder.
 * @returns {number} Exit code.
 */
export function main(argv, cwd = process.cwd()) {
  /** @type {ReturnType<typeof parseArgs>} */
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        history: { type: 'string', multiple: true },
        root: { type: 'string' },
        date: { type: 'string' },
        out: { type: 'string' },
        json: { type: 'boolean' },
        'dry-run': { type: 'boolean' },
      },
    });
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n${USAGE}`);
    return 2;
  }
  const { values, positionals } = parsed;
  const date = typeof values.date === 'string' ? values.date : undefined;
  if (positionals.length === 0 || (date !== undefined && !DATE.test(date))) {
    process.stderr.write(USAGE);
    return 2;
  }
  const root = resolve(cwd, typeof values.root === 'string' ? values.root : '.');
  /** @type {Benchmark} */
  let bench;
  /** @type {HistoryPoint[]} */
  let history;
  try {
    const files = positionals.flatMap((p) => findReports(resolve(cwd, p)));
    if (files.length === 0) throw new Error('no report found');
    bench = readBenchmark(files, root, date);
    const paths = Array.isArray(values.history) ? values.history.map(String) : [];
    history = paths.map((p) => readHistory(resolve(cwd, p), root));
  } catch (error) {
    process.stderr.write(
      `cannot read the reports: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return 2;
  }
  if (bench.date === '') {
    process.stderr.write('the reports carry no start date; pass --date\n');
    return 2;
  }
  const out = resolve(
    cwd,
    typeof values.out === 'string'
      ? values.out
      : join(root, 'docs', 'benchmarks', bench.date, 'BENCHMARK.html'),
  );
  const pagePath = railPath(root, out);
  const html = renderPage({ bench, history, pagePath });
  const failures = [...checkPage(html, dirname(out)), ...pathLeaks(html, root)];
  const write = values['dry-run'] !== true && failures.length === 0;
  if (write) {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, html);
  }
  const summary = {
    out,
    written: write,
    date: bench.date,
    reports: bench.files.length,
    gateOk: bench.report.ok,
    problems: bench.report.problems,
    failures,
    skills: bench.report.skills.map((s) => ({ skill: s.skill, verdict: s.verdict, gain: s.gain })),
  };
  if (values.json === true) process.stdout.write(`${JSON.stringify(summary)}\n`);
  else {
    for (const f of failures) process.stdout.write(`FAIL page: ${f.message}\n`);
    process.stdout.write(
      `${write ? 'wrote' : 'would write'} ${out}: ${bench.report.skills.length} skills from ${bench.files.length} reports, gate ${bench.report.ok ? 'passes' : 'fails'}\n`,
    );
  }
  return failures.length === 0 ? 0 : 1;
}

/**
 * Tells whether this module is the script Node was asked to run, also when it was started through a
 * symlink such as a package manager's bin link (Node resolves symlinks in `import.meta.url` but not
 * in `process.argv[1]`).
 * @returns {boolean} True when run as a command, false when imported.
 */
function isEntryPoint() {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  process.exitCode = main(process.argv.slice(2));
}
