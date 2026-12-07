#!/usr/bin/env node
// Proves a case's judge-free graders offline, before any paid run. Each case keeps fixtures:
//   evals/<case>/fixtures/good/       a known-good run
//   evals/<case>/fixtures/bad-<x>/    one or more known-bad runs
// A fixture holds `reply.md` (the agent's last message), `files/` (the files the agent wrote,
// at their workspace paths; each also counts as one Write call) and, optionally, `trace.jsonl`
// (the run's trace, one event per line, for `trace` targets). An empty run (no reply, no files,
// no trace) is always added as a bad run.
// A grader is proved when it passes on the good run and fails on at least one bad-* fixture that
// holds its input (the file it reads, a reply, written files). The empty run, or a fixture without
// the file, does not count: a file grader fails there whatever its pattern says. `regex`
// (targets last_message, files, a file, and trace when the good fixture has a trace),
// `file_exists` and `tool_used` on Write are proved; other graders (`llm`, other tools) are listed
// as not provable offline.
// Usage: node prove-graders.mjs [--root <dir>] [--case <name-prefix>] [--json]
// Exit codes: 0 every provable grader proved, 1 a grader failed its proof or nothing was proved,
// 2 usage error.

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, matchesGlob, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { loadCases } from './cases.mjs';

/** Name of the empty run every case is also proved against. */
const EMPTY = '(empty run)';

/**
 * @typedef {object} Run
 * @property {string} name Fixture name.
 * @property {string} reply The last message.
 * @property {Map<string, string>} files Written files by workspace path.
 * @property {string | null} trace The run's trace, one event per line, or null when the fixture
 *   has none.
 */

/**
 * @typedef {object} GraderProof
 * @property {string} grader Grader name.
 * @property {'proved' | 'failed' | 'not-provable'} status The outcome.
 * @property {string[]} failedOn Fixtures the grader failed on.
 * @property {string} detail Why it failed or cannot be proved, empty when proved.
 */

/**
 * @typedef {object} CaseProof
 * @property {string} name Case name.
 * @property {boolean} ok True when every provable grader is proved.
 * @property {GraderProof[]} graders One entry per grader.
 */

/**
 * Reads every file below a folder.
 * @param {string} dir Folder.
 * @returns {Map<string, string>} Contents by path relative to the folder, with `/` separators.
 */
function readTree(dir) {
  /** @type {Map<string, string>} */
  const files = new Map();
  if (!existsSync(dir)) return files;
  /**
   * Walks one folder.
   * @param {string} folder Folder to walk.
   */
  const visit = (folder) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) visit(path);
      else files.set(relative(dir, path).split('\\').join('/'), readFileSync(path, 'utf8'));
    }
  };
  visit(dir);
  return files;
}

/**
 * Loads a case's fixture runs, plus the implicit empty run.
 * @param {string} caseDir Case folder.
 * @returns {{ good: Run | null, bad: Run[] }} The runs.
 */
export function loadFixtures(caseDir) {
  const root = join(caseDir, 'fixtures');
  /**
   * Loads one fixture folder.
   * @param {string} name Folder name.
   * @returns {Run} The run.
   */
  const load = (name) => {
    const reply = join(root, name, 'reply.md');
    const trace = join(root, name, 'trace.jsonl');
    return {
      name,
      reply: existsSync(reply) ? readFileSync(reply, 'utf8') : '',
      files: readTree(join(root, name, 'files')),
      trace: existsSync(trace) ? readFileSync(trace, 'utf8') : null,
    };
  };
  const names = existsSync(root)
    ? readdirSync(root, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort()
    : [];
  return {
    good: names.includes('good') ? load('good') : null,
    bad: [
      ...names.filter((n) => n.startsWith('bad')).map(load),
      { name: EMPTY, reply: '', files: new Map(), trace: null },
    ],
  };
}

/**
 * Applies one grader to one run.
 * @param {Record<string, unknown>} config Grader frontmatter.
 * @param {Run} run The run.
 * @returns {boolean | string} Pass or fail, or why the grader cannot be applied offline.
 */
export function applyGrader(config, run) {
  if (config.type === 'regex') {
    const target = config.target ?? 'last_message';
    /** @type {string} */
    let text;
    if (target === 'last_message') text = run.reply;
    else if (target === 'files') text = [...run.files.keys()].join('\n');
    else if (typeof target === 'object' && target !== null && 'path' in target) {
      const content = run.files.get(String(target.path));
      // The eval runner fails a file grader, even `not_contains`, when the file is missing.
      if (content === undefined) return false;
      text = content;
    } else if (target === 'trace') {
      if (typeof run.trace !== 'string') {
        return 'regex target "trace" needs a trace.jsonl fixture or a live run';
      }
      text = run.trace;
    } else return `regex target ${JSON.stringify(target)} needs a live run`;
    const flags = String(config.flags ?? '');
    const match = String(config.match ?? 'contains');
    const found = (
      text.match(new RegExp(String(config.pattern), `${flags.replace('g', '')}g`)) ?? []
    ).length;
    if (match === 'contains') return found > 0;
    if (match === 'not_contains') return found === 0;
    const count = /^count:(\d+)$/.exec(match);
    return count === null ? `unknown match "${match}"` : found === Number(count[1]);
  }
  if (config.type === 'file_exists') {
    const exists = [...run.files.keys()].some((path) => matchesGlob(path, String(config.path)));
    return config.exists === false ? !exists : exists;
  }
  if (config.type === 'tool_used' && config.tool === 'Write') {
    const pattern = typeof config.input_match === 'string' ? new RegExp(config.input_match) : null;
    const calls = [...run.files].filter(
      ([path, content]) =>
        pattern === null || pattern.test(JSON.stringify({ file_path: path, content })),
    ).length;
    const min = typeof config.min === 'number' ? config.min : 1;
    const max = typeof config.max === 'number' ? config.max : Infinity;
    return calls >= min && calls <= max;
  }
  return `${String(config.type)}${config.tool === undefined ? '' : ` on ${String(config.tool)}`} needs a live run`;
}

/**
 * Tells whether a run holds what a grader reads, so failing it tests the grader's check rather than
 * a missing input: the target file for a file target, a reply for the last message, written files
 * for the file list and for Write calls.
 * @param {Record<string, unknown>} config Grader frontmatter.
 * @param {Run} run The run.
 * @returns {boolean} True when the run holds the grader's input.
 */
export function holdsInput(config, run) {
  if (config.type === 'file_exists') return true;
  if (config.type === 'tool_used') return run.files.size > 0;
  const target = config.target ?? 'last_message';
  if (target === 'last_message') return run.reply.trim() !== '';
  if (target === 'files') return run.files.size > 0;
  if (target === 'trace') return typeof run.trace === 'string' && run.trace.trim() !== '';
  if (typeof target === 'object' && target !== null && 'path' in target) {
    return run.files.has(String(target.path));
  }
  return false;
}

/**
 * Tells why a grader's patterns do not compile.
 * @param {Record<string, unknown>} config Grader frontmatter.
 * @returns {string | null} The compile error, or null when every pattern compiles.
 */
export function patternError(config) {
  try {
    if (config.type === 'regex') new RegExp(String(config.pattern), String(config.flags ?? ''));
    if (typeof config.input_match === 'string') new RegExp(config.input_match);
    return null;
  } catch (error) {
    return `the pattern does not compile: ${error instanceof Error ? error.message : String(error)}`;
  }
}

/**
 * Proves every grader of one case against its fixtures.
 * @param {import('./cases.mjs').EvalCase} evalCase The case.
 * @returns {CaseProof | null} The proof, or null when the case has no good fixture.
 */
export function proveCase(evalCase) {
  const { good, bad } = loadFixtures(evalCase.dir);
  if (good === null) return null;
  const graders = evalCase.graders.map((grader) => {
    const invalid = patternError(grader.config);
    if (invalid !== null) {
      return { grader: grader.name, status: 'failed', failedOn: [], detail: invalid };
    }
    const onGood = applyGrader(grader.config, good);
    if (typeof onGood === 'string') {
      return { grader: grader.name, status: 'not-provable', failedOn: [], detail: onGood };
    }
    const failedOn = bad
      .filter((run) => applyGrader(grader.config, run) === false)
      .map((r) => r.name);
    /** @type {string[]} */
    const why = [];
    if (!onGood) why.push('fails on the good run');
    // Only a bad-* fixture that holds the grader's input proves its check: the empty run, or a run
    // without the target file, fails a file grader whatever its pattern says.
    const proving = bad.filter(
      (run) => run.name !== EMPTY && failedOn.includes(run.name) && holdsInput(grader.config, run),
    );
    if (proving.length === 0) {
      why.push('fails no bad-* fixture that holds its input; add a known-bad run it must fail');
    }
    return {
      grader: grader.name,
      status: why.length === 0 ? 'proved' : 'failed',
      failedOn,
      detail: why.join('; '),
    };
  });
  return {
    name: evalCase.name,
    ok: graders.every((g) => g.status !== 'failed'),
    graders: /** @type {GraderProof[]} */ (graders),
  };
}

/**
 * Runs the command line and returns the exit code.
 * @param {string[]} argv Arguments after the script name.
 * @returns {number} Exit code.
 */
export function main(argv) {
  let root = '.';
  /** @type {string | undefined} */
  let only;
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--json') json = true;
    else if ((argv[i] === '--root' || argv[i] === '--case') && i + 1 < argv.length) {
      if (argv[i] === '--root') root = argv[i + 1];
      else only = argv[i + 1];
      i += 1;
    } else {
      process.stderr.write('usage: prove-graders.mjs [--root <dir>] [--case <prefix>] [--json]\n');
      return 2;
    }
  }
  const dir = resolve(root);
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    process.stderr.write(`not a folder: ${root}\n`);
    return 2;
  }
  const cases = loadCases(dir).filter((c) => only === undefined || c.name.startsWith(only));
  /** @type {CaseProof[]} */
  const proofs = [];
  /** @type {string[]} */
  const unproved = [];
  /** @type {Run} */
  const empty = { name: EMPTY, reply: '', files: new Map() };
  for (const evalCase of cases) {
    const proof = proveCase(evalCase);
    if (proof !== null) proofs.push(proof);
    // A case whose graders all need a live run (a trigger case) has nothing to prove offline.
    else if (
      evalCase.graders.some(
        (g) => patternError(g.config) !== null || typeof applyGrader(g.config, empty) !== 'string',
      )
    ) {
      unproved.push(evalCase.name);
    }
  }
  // A proof that inspects nothing fails: a named case must have fixtures, and some case must.
  const missing = only === undefined ? [] : unproved;
  const ok = proofs.length > 0 && missing.length === 0 && proofs.every((p) => p.ok);
  if (json) {
    process.stdout.write(`${JSON.stringify({ ok, proofs, withoutFixtures: unproved })}\n`);
  } else {
    if (proofs.length === 0) process.stdout.write('FAIL no case has a fixtures/good folder\n');
    for (const name of missing) process.stdout.write(`FAIL ${name}: no fixtures/good folder\n`);
    for (const proof of proofs) {
      for (const g of proof.graders) {
        const label = { proved: 'PASS', failed: 'FAIL', 'not-provable': 'SKIP' }[g.status];
        const detail = g.status === 'proved' ? `fails on ${g.failedOn.join(', ')}` : g.detail;
        process.stdout.write(`${label} ${proof.name}/${g.grader}: ${detail}\n`);
      }
    }
    if (only === undefined && unproved.length > 0) {
      process.stdout.write(`NOTE ${unproved.length} cases have no fixtures yet\n`);
    }
  }
  return ok ? 0 : 1;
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
