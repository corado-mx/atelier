#!/usr/bin/env node
// Prepares the review package a reviewer reads: the diff from a recorded base commit, the changed
// files, the project's standards, the spec, the author's report marked unverified, the rubric, and
// a manifest with both model ids and the reviewer panel sized to the diff. Refuses when the writer
// and reviewer are the same model.
// Usage: node review-package.mjs --base <ref> --writer <model> --reviewer <model>
//          [--head <ref>] [--spec <file>] [--report <file>] [--out <dir>] [--json]
// Exit codes: 0 package written, 1 refused (see code), 2 usage error.

import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Effort words that may follow a model name, such as "Claude Opus 5.5 high". */
const EFFORT_WORDS = /\s+(?:low|medium|high|xhigh|max)$/i;

/** Files that hold a project's written standards, read at the root and in every changed folder. */
export const STANDARD_FILES = ['AGENTS.md', 'CLAUDE.md', 'CONTRIBUTING.md', 'CODING_STANDARDS.md'];

/** Largest changed file copied into the package, in bytes. */
export const MAX_FILE_BYTES = 256 * 1024;

/** Paths that do not count toward the diff size: lockfiles, build output, snapshots, maps. */
export const NOT_EFFECTIVE =
  /(?:^|\/)(?:pnpm-lock\.yaml|package-lock\.json|yarn\.lock|bun\.lockb?|Cargo\.lock|poetry\.lock|uv\.lock)$|(?:^|\/)(?:dist|build|generated|__generated__)\/|\.(?:snap|map)$|\.min\.(?:js|css)$/;

/**
 * Review concerns. `always` concerns are on every panel; the others join when a changed path
 * matches. The rubric in the package says what each concern looks for.
 * @type {{ id: string, always?: boolean, pattern?: RegExp }[]}
 */
export const CONCERNS = [
  { id: 'correctness', always: true },
  { id: 'standards', always: true },
  {
    id: 'security',
    pattern:
      /auth|login|session|token|secret|password|credential|crypto|permission|policy|guard|hooks?\/|\.github\/workflows\/|(?:Docker|Container)file/i,
  },
  {
    id: 'contracts',
    pattern: /schema|openapi|zod|contract|\.proto$|(?:^|\/)(?:api|routes?|handlers?)\//i,
  },
  { id: 'migrations', pattern: /(?:^|\/)migrations?\/|\.sql$|drizzle/i },
  { id: 'boundaries', pattern: /(?:^|\/)(?:domain|ports?|adapters?|application|core)\//i },
  { id: 'tests', pattern: /\.(?:test|spec)\.|(?:^|\/)(?:__tests__|tests?|e2e)\//i },
  { id: 'accessibility', pattern: /\.(?:tsx|jsx|vue|svelte|html|css)$/i },
];

/**
 * @typedef {object} ChangedFile
 * @property {string} path Path relative to the repository root.
 * @property {number | null} added Lines added, or null for a binary file.
 * @property {number | null} removed Lines removed, or null for a binary file.
 */

/**
 * @typedef {object} Reviewer
 * @property {number} reviewer 1-based reviewer number.
 * @property {string[]} concerns Concerns this reviewer covers.
 */

/**
 * Normalizes a model name or id so "Claude Opus 5.5 high" and "claude-opus-5-5" compare equal.
 * @param {string} model Model name or id.
 * @returns {string} Lowercase letters and digits only.
 */
export function normalizeModel(model) {
  return model
    .trim()
    .replace(EFFORT_WORDS, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Tells whether two model names or ids name the same model.
 * @param {string} a First model.
 * @param {string} b Second model.
 * @returns {boolean} True when they match after normalizing.
 */
export function sameModel(a, b) {
  return normalizeModel(a) !== '' && normalizeModel(a) === normalizeModel(b);
}

/**
 * Parses `git diff --numstat` output.
 * @param {string} text The output.
 * @returns {ChangedFile[]} One entry per changed path.
 */
export function parseNumstat(text) {
  return text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const [added, removed, ...rest] = line.split('\t');
      return {
        path: rest.join('\t'),
        added: added === '-' ? null : Number(added),
        removed: removed === '-' ? null : Number(removed),
      };
    });
}

/**
 * Counts changed lines that a reviewer reads: no lockfiles, build output or binary files.
 * @param {ChangedFile[]} files Changed files.
 * @returns {number} Effective changed lines.
 */
export function effectiveLines(files) {
  return files
    .filter((file) => file.added !== null && !NOT_EFFECTIVE.test(file.path))
    .reduce((sum, file) => sum + (file.added ?? 0) + (file.removed ?? 0), 0);
}

/**
 * Sizes the reviewer panel to the diff. Under 50 effective lines one reviewer covers every
 * concern. Otherwise each concern gets its own reviewer, and over 300 lines correctness gets two.
 * @param {ChangedFile[]} files Changed files.
 * @param {{ hasSpec: boolean }} options Whether a spec was given, which adds the spec concern.
 * @returns {{ lines: number, concerns: string[], panel: Reviewer[] }} The plan.
 */
export function selectPanel(files, options) {
  const lines = effectiveLines(files);
  const concerns = CONCERNS.filter(
    (concern) =>
      concern.always === true ||
      files.some((file) => concern.pattern !== undefined && concern.pattern.test(file.path)),
  ).map((concern) => concern.id);
  if (options.hasSpec) concerns.splice(2, 0, 'spec');
  /** @type {string[][]} */
  let groups;
  if (lines < 50) groups = [concerns];
  else {
    groups = concerns.map((concern) => [concern]);
    if (lines > 300) groups.splice(1, 0, ['correctness']);
  }
  return {
    lines,
    concerns,
    panel: groups.map((group, index) => ({ reviewer: index + 1, concerns: group })),
  };
}

/**
 * Runs git with settings that stop a repository's config from running programs.
 * @param {string} cwd Repository folder.
 * @param {string[]} args Git arguments.
 * @returns {{ ok: boolean, stdout: Buffer, stderr: string }} The result.
 */
function git(cwd, args) {
  const run = spawnSync(
    'git',
    ['-c', 'core.fsmonitor=false', '-c', 'core.pager=cat', '-c', 'core.quotePath=false', ...args],
    { cwd, maxBuffer: 256 * 1024 * 1024 },
  );
  return {
    ok: run.status === 0,
    stdout: run.stdout ?? Buffer.alloc(0),
    stderr: (run.stderr ?? Buffer.alloc(0)).toString('utf8').trim(),
  };
}

/**
 * @typedef {object} PackageOptions
 * @property {string} cwd A folder inside the repository.
 * @property {string} base Base ref; the package diffs from its merge base with head.
 * @property {string} head Head ref.
 * @property {string} writer Model that wrote the change.
 * @property {string} reviewer Model that will review it.
 * @property {string | null} spec Spec or ticket file, or null.
 * @property {string | null} report The author's report file, or null.
 * @property {string | null} out Package folder, or null for one in the system temp folder.
 */

/**
 * @typedef {object} PackageResult
 * @property {boolean} ok True when the package was written.
 * @property {string} code Stable code: ok, same-model, model-missing, not-a-repo, bad-ref,
 *   empty-diff, out-inside-repo, file-missing.
 * @property {string} message One line for people.
 * @property {string | null} out The package folder, when written.
 * @property {Manifest | null} manifest The manifest, when written.
 */

/**
 * @typedef {object} Manifest
 * @property {number} version Manifest format version.
 * @property {string} base Full SHA of the base commit (the merge base).
 * @property {string} head Full SHA of the reviewed commit.
 * @property {string} writer Model that wrote the change.
 * @property {string} reviewer Model that reviews it.
 * @property {number} effectiveLines Changed lines a reviewer reads.
 * @property {string[]} concerns Concerns the diff touches.
 * @property {Reviewer[]} panel Reviewers to dispatch, each with its concerns.
 * @property {string[]} files Changed files copied under files/.
 * @property {{ path: string, reason: string }[]} skipped Changed files not copied, and why.
 * @property {string[]} standards Standards files copied under standards/.
 * @property {string | null} spec The spec file in the package, or null.
 * @property {string | null} authorReport The author's report in the package, or null.
 */

/**
 * Builds a refusal.
 * @param {string} code Stable code.
 * @param {string} message One line for people.
 * @returns {PackageResult} The refusal.
 */
function refuse(code, message) {
  return { ok: false, code, message, out: null, manifest: null };
}

/**
 * Writes a file inside the package, refusing paths that would leave it.
 * @param {string} out Package folder.
 * @param {string} rel Path inside the package.
 * @param {Buffer | string} data Contents.
 * @returns {void}
 */
function writeInside(out, rel, data) {
  const target = resolve(out, rel);
  if (!target.startsWith(`${resolve(out)}${sep}`))
    throw new Error(`path leaves the package: ${rel}`);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, data);
}

/**
 * Prepares the review package.
 * @param {PackageOptions} options What to package.
 * @returns {PackageResult} The result.
 */
export function buildPackage(options) {
  if (options.writer.trim() === '' || options.reviewer.trim() === '') {
    return refuse('model-missing', 'name both the writer and the reviewer model; never guess them');
  }
  if (sameModel(options.writer, options.reviewer)) {
    return refuse(
      'same-model',
      `the writer and the reviewer are the same model (${options.writer}); pick a different reviewer`,
    );
  }
  const top = git(options.cwd, ['rev-parse', '--show-toplevel']);
  if (!top.ok) return refuse('not-a-repo', `not inside a git repository: ${top.stderr}`);
  const root = top.stdout.toString('utf8').trim();
  const head = git(root, ['rev-parse', '--verify', '--end-of-options', `${options.head}^{commit}`]);
  const baseRef = git(root, [
    'rev-parse',
    '--verify',
    '--end-of-options',
    `${options.base}^{commit}`,
  ]);
  if (!head.ok || !baseRef.ok) {
    return refuse('bad-ref', `cannot resolve ${!head.ok ? options.head : options.base}`);
  }
  const headSha = head.stdout.toString('utf8').trim();
  const mergeBase = git(root, ['merge-base', baseRef.stdout.toString('utf8').trim(), headSha]);
  if (!mergeBase.ok)
    return refuse('bad-ref', `no merge base between ${options.base} and ${options.head}`);
  const baseSha = mergeBase.stdout.toString('utf8').trim();
  const diffArgs = ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames'];
  const numstat = git(root, [...diffArgs, '--numstat', baseSha, headSha]);
  const files = parseNumstat(numstat.stdout.toString('utf8'));
  if (files.length === 0)
    return refuse('empty-diff', `no changes between ${baseSha} and ${headSha}`);
  for (const [label, file] of [
    ['spec', options.spec],
    ['report', options.report],
  ]) {
    if (file !== null && !existsSync(file))
      return refuse('file-missing', `${label} file not found: ${file}`);
  }

  const out = resolve(options.out ?? join(tmpdir(), `review-${headSha.slice(0, 12)}`));
  const fromRoot = relative(root, out);
  if (fromRoot === '' || (!fromRoot.startsWith('..') && !isAbsolute(fromRoot))) {
    return refuse('out-inside-repo', `write the package outside the repository, not ${out}`);
  }
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });

  writeInside(out, 'diff.patch', git(root, [...diffArgs, baseSha, headSha]).stdout);
  /** @type {string[]} */
  const copied = [];
  /** @type {{ path: string, reason: string }[]} */
  const skipped = [];
  for (const file of files) {
    const blob = git(root, ['cat-file', 'blob', `${headSha}:${file.path}`]);
    if (!blob.ok) skipped.push({ path: file.path, reason: 'deleted' });
    else if (file.added === null) skipped.push({ path: file.path, reason: 'binary' });
    else if (blob.stdout.length > MAX_FILE_BYTES)
      skipped.push({ path: file.path, reason: 'too large' });
    else {
      writeInside(out, join('files', file.path), blob.stdout);
      copied.push(file.path);
    }
  }
  const folders = new Set(['']);
  for (const file of files) {
    let dir = dirname(file.path);
    while (dir !== '.' && dir !== '') {
      folders.add(dir);
      dir = dirname(dir);
    }
  }
  /** @type {string[]} */
  const standards = [];
  for (const folder of [...folders].sort()) {
    for (const name of STANDARD_FILES) {
      const path = folder === '' ? name : `${folder}/${name}`;
      const blob = git(root, ['cat-file', 'blob', `${headSha}:${path}`]);
      if (blob.ok) {
        writeInside(out, join('standards', path), blob.stdout);
        standards.push(path);
      }
    }
  }
  if (options.spec !== null) copyFileSync(options.spec, join(out, 'spec.md'));
  if (options.report !== null) {
    writeInside(
      out,
      'author-report.md',
      `> UNVERIFIED: the author's own report. Check every claim against the diff and the files.\n\n${readFileSync(options.report, 'utf8')}`,
    );
  }
  copyFileSync(
    fileURLToPath(new URL('../references/rubric.md', import.meta.url)),
    join(out, 'rubric.md'),
  );

  const plan = selectPanel(files, { hasSpec: options.spec !== null });
  /** @type {Manifest} */
  const manifest = {
    version: 1,
    base: baseSha,
    head: headSha,
    writer: options.writer.trim(),
    reviewer: options.reviewer.trim(),
    effectiveLines: plan.lines,
    concerns: plan.concerns,
    panel: plan.panel,
    files: copied,
    skipped,
    standards,
    spec: options.spec !== null ? 'spec.md' : null,
    authorReport: options.report !== null ? 'author-report.md' : null,
  };
  writeInside(out, 'manifest.json', `${JSON.stringify(manifest, null, 2)}\n`);
  return { ok: true, code: 'ok', message: `package written to ${out}`, out, manifest };
}

/**
 * Runs the command line and returns the exit code.
 * @param {string[]} argv Arguments after the script name.
 * @returns {number} Exit code.
 */
export function main(argv) {
  const usage =
    'usage: review-package.mjs --base <ref> --writer <model> --reviewer <model> [--head <ref>] [--spec <file>] [--report <file>] [--out <dir>] [--json]\n';
  const json = argv.includes('--json');
  const args = argv.filter((arg) => arg !== '--json');
  const known = ['base', 'head', 'writer', 'reviewer', 'spec', 'report', 'out'];
  /** @type {Record<string, string>} */
  const flags = {};
  for (let index = 0; index < args.length; index += 2) {
    const name = args[index].replace(/^--/, '');
    const value = args[index + 1];
    if (!args[index].startsWith('--') || !known.includes(name) || value === undefined) {
      process.stderr.write(usage);
      return 2;
    }
    flags[name] = value;
  }
  if (flags.base === undefined || flags.writer === undefined || flags.reviewer === undefined) {
    process.stderr.write(usage);
    return 2;
  }
  const result = buildPackage({
    cwd: process.cwd(),
    base: flags.base,
    head: flags.head ?? 'HEAD',
    writer: flags.writer,
    reviewer: flags.reviewer,
    spec: flags.spec ?? null,
    report: flags.report ?? null,
    out: flags.out ?? null,
  });
  if (json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  else {
    process.stdout.write(`${result.ok ? 'OK' : 'REFUSED'} ${result.code}: ${result.message}\n`);
    if (result.manifest !== null) {
      process.stdout.write(`${result.manifest.effectiveLines} effective lines; panel:\n`);
      for (const member of result.manifest.panel) {
        process.stdout.write(`  reviewer ${member.reviewer}: ${member.concerns.join(', ')}\n`);
      }
    }
  }
  return result.ok ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
