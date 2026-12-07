#!/usr/bin/env node
// Prepares the review package a reviewer reads: the diff from a recorded base commit, the changed
// files, the project's standards, the spec, the author's report marked unverified, the rubric, and
// a manifest with both model ids and the reviewer panel sized to the diff. Refuses when the writer
// and reviewer are the same model.
// Usage: node review-package.mjs --base <ref> --writer <model> --reviewer <model>
//          [--head <ref>] [--spec <file>] [--report <file>] [--out <dir>] [--json]
// Exit codes: 0 package written, 1 refused (see code), 2 usage error.

import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { compareModels } from './models.mjs';

/** File this script writes into every package folder, so it only ever deletes its own folders. */
export const MARKER = '.atelier-review-package';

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
 * Parses `git diff --numstat -z --no-renames` output, where each record is
 * `<added>\t<removed>\t<path>` ending in a NUL, so paths are never quoted.
 * @param {string} text The output.
 * @returns {ChangedFile[]} One entry per changed path.
 */
export function parseNumstat(text) {
  return text
    .split('\0')
    .filter((record) => record.trim() !== '')
    .map((record) => {
      const [added, removed, ...rest] = record.split('\t');
      return {
        path: rest.join('\t'),
        added: added === '-' ? null : Number(added),
        removed: removed === '-' ? null : Number(removed),
      };
    });
}

/**
 * Lists the new-side line numbers of the `+` lines in a one-file unified diff. Context and
 * removed lines are not changes in the new file, so they are left out.
 * @param {string} patch Unified diff of one file.
 * @returns {number[]} Added line numbers, ascending.
 */
export function addedLines(patch) {
  /** @type {number[]} */
  const added = [];
  let next = 0;
  let inHunk = false;
  for (const line of patch.split('\n')) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (line.startsWith('diff --git ')) inHunk = false;
    else if (hunk !== null) {
      next = Number(hunk[1]);
      inHunk = true;
    } else if (!inHunk || line.startsWith('\\')) continue;
    else if (line.startsWith('+')) added.push(next++);
    else if (line.startsWith(' ')) next += 1;
    else if (!line.startsWith('-')) inHunk = false;
  }
  return added;
}

/**
 * Decides whether the package may be written to a folder, which this script then empties.
 * A folder that holds the repository is never allowed, nor one inside it. An existing folder
 * must be empty or carry this script's marker, so a caller-named folder is never deleted.
 * @param {string} root Repository root.
 * @param {string} out Package folder, absolute.
 * @returns {{ code: string, message: string } | null} A refusal, or null when the folder is safe.
 */
export function checkOutFolder(root, out) {
  const repoFromOut = relative(out, root);
  if (repoFromOut === '' || (!repoFromOut.startsWith('..') && !isAbsolute(repoFromOut))) {
    return {
      code: 'out-contains-repo',
      message: `${out} holds the repository; pick another folder`,
    };
  }
  const outFromRoot = relative(root, out);
  if (!outFromRoot.startsWith('..') && !isAbsolute(outFromRoot)) {
    return {
      code: 'out-inside-repo',
      message: `write the package outside the repository, not ${out}`,
    };
  }
  if (!existsSync(out)) return null;
  if (!statSync(out).isDirectory()) {
    return { code: 'out-not-a-folder', message: `${out} exists and is not a folder` };
  }
  if (readdirSync(out).length === 0 || existsSync(join(out, MARKER))) return null;
  return {
    code: 'out-not-empty',
    message: `${out} is not empty and is not a review package; pick a new or empty folder`,
  };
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
 * @property {string} code Stable code: ok, same-model, model-unsure, model-missing, not-a-repo,
 *   bad-ref, empty-diff, out-contains-repo, out-inside-repo, out-not-a-folder, out-not-empty,
 *   file-missing.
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
 * @property {Record<string, number[]>} addedLines Line numbers each copied file adds or changes.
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
  const models = compareModels(options.writer, options.reviewer);
  if (models === 'same') {
    return refuse(
      'same-model',
      `the writer and the reviewer are the same model (${options.writer}); pick a different reviewer`,
    );
  }
  if (models === 'unsure') {
    return refuse(
      'model-unsure',
      `cannot tell whether ${options.writer} and ${options.reviewer} differ; name both by full model id`,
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
  const numstat = git(root, [...diffArgs, '--numstat', '-z', baseSha, headSha]);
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
  const unsafe = checkOutFolder(root, out);
  if (unsafe !== null) return refuse(unsafe.code, unsafe.message);
  // Safe: the folder is new, empty, or one this script wrote (it carries the marker).
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  writeInside(out, MARKER, 'Written by the atelier pr-review skill. Safe to delete.\n');

  writeInside(out, 'diff.patch', git(root, [...diffArgs, baseSha, headSha]).stdout);
  /** @type {string[]} */
  const copied = [];
  /** @type {Record<string, number[]>} */
  const added = {};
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
      const one = git(root, [...diffArgs, '-U0', baseSha, headSha, '--', `:(literal)${file.path}`]);
      added[file.path] = addedLines(one.stdout.toString('utf8'));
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
    addedLines: added,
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
