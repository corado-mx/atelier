#!/usr/bin/env node
// Checks a repository against the corado-mx repo conventions that a program can decide:
// agent instruction files, design doc placement, personal paths in committed docs, the branch
// name and, when given, the PR title.
// Usage: node check-repo.mjs [--root <dir>] [--branch <name>] [--title <pr-title>] [--json]
//   --branch defaults to the checked-out branch; --title is checked only when given.
// Exit codes: 0 every check passes, 1 at least one failure, 2 usage error.

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

/** Pull request title: ticket id, then a Conventional Commit header. */
export const PR_TITLE =
  /^[A-Z]+-\d+ (feat|fix|docs|refactor|test|build|ci|chore|perf|revert)(\(.+\))?!?: .+/;

/** Branch name: starts with the ticket id. */
export const BRANCH = /^[A-Za-z]+-\d+(?:[-/][A-Za-z0-9._/-]*)?$/;

/** Branches exempt from the ticket-id rule: default branches and bot branches. */
export const EXEMPT_BRANCH = /^(?:main|master|renovate\/.*|changeset-release\/.*)$/;

/** File names the design-doc skill gives its drafts; supporting Markdown keeps other names. */
export const DRAFT_NAMES = new Set(['readme.md', 'design.md', 'research.md']);

/** Folders never searched. */
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'coverage', '.turbo']);

/** Text files under docs/ whose content the personal-path rule reads. */
const DOC_TEXT = /\.(?:md|markdown|html?)$/i;

/** Text that points at a personal or machine path. */
const PERSONAL_PATH = /(^|[\s"'`(=])~[\\/]|(^|[^\w.-])\/(?:home|Users)\/|[A-Za-z]:\\Users\\/m;

/**
 * @typedef {object} Failure
 * @property {string} code Stable code, such as claude-md-missing or branch-name.
 * @property {string} file Path relative to the root, or "" when not about a file.
 * @property {string} message One line for people.
 */

/**
 * Lists every file below a folder, skipping build output, dependencies and .git.
 * @param {string} dir Folder to walk.
 * @returns {string[]} Absolute file paths.
 */
function walk(dir) {
  /** @type {string[]} */
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(path));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

/**
 * Removes fenced code blocks and inline code, which hold examples rather than imports.
 * @param {string} text Markdown.
 * @returns {string} Markdown without code.
 */
function stripCode(text) {
  return text.replace(/^(```|~~~)[\s\S]*?^\1[^\n]*$/gm, '').replace(/`[^`\n]*`/g, '');
}

/**
 * Checks every AGENTS.md: a one-line CLAUDE.md beside it, no imports from outside the repo, and
 * no personal paths.
 * @param {string} root Repository root.
 * @param {string[]} files Every file in the repository.
 * @returns {Failure[]} Failures found.
 */
export function checkAgentFiles(root, files) {
  /** @type {Failure[]} */
  const failures = [];
  for (const file of files.filter((path) => basename(path) === 'CLAUDE.md')) {
    if (!existsSync(join(dirname(file), 'AGENTS.md'))) {
      failures.push({
        code: 'agents-md-missing',
        file: relative(root, file),
        message: 'move its text into an AGENTS.md beside it and leave only "@AGENTS.md" here',
      });
    }
  }
  for (const file of files.filter((path) => basename(path) === 'AGENTS.md')) {
    const rel = relative(root, file);
    const claude = join(dirname(file), 'CLAUDE.md');
    if (!existsSync(claude)) {
      failures.push({
        code: 'claude-md-missing',
        file: rel,
        message: 'add a CLAUDE.md beside it that holds only "@AGENTS.md"',
      });
    } else if (readFileSync(claude, 'utf8').trim() !== '@AGENTS.md') {
      failures.push({
        code: 'claude-md-not-one-line',
        file: relative(root, claude),
        message: 'CLAUDE.md must hold only "@AGENTS.md"; move its text into AGENTS.md',
      });
    }
    const text = readFileSync(file, 'utf8');
    if (PERSONAL_PATH.test(text)) {
      failures.push({
        code: 'agents-personal-path',
        file: rel,
        message: 'names a personal path; personal context goes in the private user-level file',
      });
    }
    for (const match of stripCode(text).matchAll(/(?:^|\s)@([^\s`'")\]]+)/gm)) {
      const target = match[1];
      const outside =
        target.startsWith('/') ||
        target.startsWith('~') ||
        relative(root, resolve(dirname(file), target)).startsWith(`..${sep}`);
      if (outside) {
        failures.push({
          code: 'agents-import-outside',
          file: rel,
          message: `imports "@${target}" from outside the repository; Claude Code may skip it`,
        });
      }
    }
  }
  return failures;
}

/**
 * Lists the files git tracks or would track (untracked but not ignored), when the root is inside
 * a git work tree.
 * @param {string} root Repository root.
 * @returns {string[] | null} Absolute file paths, or null when git cannot list them.
 */
function gitFiles(root) {
  const run = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8',
  });
  if (run.status !== 0) return null;
  return [...new Set(run.stdout.split('\0').filter((path) => path !== ''))]
    .map((path) => join(root, path))
    .filter((path) => existsSync(path))
    .filter(
      (path) =>
        !relative(root, path)
          .split(sep)
          .some((part) => SKIP_DIRS.has(part)),
    );
}

/**
 * Reads the repository's name: the package name without its scope, or the folder name.
 * @param {string} root Repository root.
 * @returns {string} The name.
 */
function repoName(root) {
  try {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    if (typeof pkg.name === 'string' && pkg.name !== '') return pkg.name.replace(/^@[^/]+\//, '');
  } catch {
    // No package.json: fall back to the folder name.
  }
  return basename(root);
}

/**
 * Checks design docs: each is docs/design/<feature>/DESIGN.html, named for a feature, with no
 * Markdown draft committed.
 * @param {string} root Repository root.
 * @param {string[]} files Every file in the repository.
 * @returns {Failure[]} Failures found.
 */
export function checkDesignDocs(root, files) {
  /** @type {Failure[]} */
  const failures = [];
  const repo = repoName(root);
  for (const file of files) {
    const parts = relative(root, file).split(sep);
    const rel = parts.join('/');
    const inDesign = parts[0] === 'docs' && parts[1] === 'design';
    const name = basename(file);
    const misplaced =
      /^design\.(?:md|html)$/i.test(name) &&
      !(inDesign && parts.length === 4 && name === 'DESIGN.html');
    if (misplaced) {
      failures.push({
        code: 'design-doc-place',
        file: rel,
        message: 'a design lives at docs/design/<feature>/DESIGN.html, with that exact case',
      });
    }
    if (!inDesign) continue;
    if (parts.length >= 4 && parts[2].toLowerCase() === repo.toLowerCase()) {
      failures.push({
        code: 'design-named-for-repo',
        file: rel,
        message: `name the folder for the feature, not the repository "${repo}"`,
      });
    }
    if (!misplaced && parts.length === 4 && DRAFT_NAMES.has(name.toLowerCase())) {
      failures.push({
        code: 'design-draft-committed',
        file: rel,
        message: 'commit only the rendered DESIGN.html; keep Markdown drafts out of git',
      });
    }
  }
  return failures;
}

/**
 * Checks every Markdown and HTML file under docs/ for a personal or machine path, such as a home
 * folder. Docs are published as they are, so the rule reads code spans and blocks too.
 * @param {string} root Repository root.
 * @param {string[]} files Every file in the repository.
 * @returns {Failure[]} Failures found.
 */
export function checkDocsPaths(root, files) {
  /** @type {Failure[]} */
  const failures = [];
  for (const file of files) {
    const parts = relative(root, file).split(sep);
    if (parts[0] !== 'docs' || !DOC_TEXT.test(file)) continue;
    if (PERSONAL_PATH.test(readFileSync(file, 'utf8'))) {
      failures.push({
        code: 'docs-personal-path',
        file: parts.join('/'),
        message: 'names a personal path; use a path relative to the repository, or none',
      });
    }
  }
  return failures;
}

/**
 * Checks a branch name against the ticket-id rule.
 * @param {string} branch Branch name.
 * @returns {Failure[]} Failures found.
 */
export function checkBranch(branch) {
  if (EXEMPT_BRANCH.test(branch) || BRANCH.test(branch)) return [];
  return [
    {
      code: 'branch-name',
      file: '',
      message: `branch "${branch}" must start with the ticket id, such as cor-110-repo-setup`,
    },
  ];
}

/**
 * Checks a pull request title.
 * @param {string} title PR title.
 * @returns {Failure[]} Failures found.
 */
export function checkTitle(title) {
  if (PR_TITLE.test(title)) return [];
  return [
    {
      code: 'pr-title',
      file: '',
      message: `title "${title}" must be "<TICKET-ID> <type>[(scope)][!]: <summary>", such as "COR-107 docs: design the agent kit"`,
    },
  ];
}

/**
 * Reads the checked-out branch.
 * @param {string} root Repository root.
 * @returns {string | null} The branch, or null when it cannot be read (detached or no git).
 */
function currentBranch(root) {
  const run = spawnSync('git', ['branch', '--show-current'], { cwd: root, encoding: 'utf8' });
  const branch = run.status === 0 ? run.stdout.trim() : '';
  return branch === '' ? null : branch;
}

/**
 * Runs every check.
 * @param {{ root: string, branch: string | null, title: string | null }} input What to check.
 * @returns {{ ok: boolean, branch: string | null, failures: Failure[] }} The verdict.
 */
export function checkRepo({ root, branch, title }) {
  const files = gitFiles(root) ?? walk(root);
  const failures = [
    ...checkAgentFiles(root, files),
    ...checkDesignDocs(root, files),
    ...checkDocsPaths(root, files),
  ];
  if (branch !== null) failures.push(...checkBranch(branch));
  if (title !== null) failures.push(...checkTitle(title));
  return { ok: failures.length === 0, branch, failures };
}

/**
 * Runs the command line and returns the exit code.
 * @param {string[]} argv Arguments after the script name.
 * @returns {number} Exit code.
 */
export function main(argv) {
  /** @type {Record<string, string | boolean | undefined>} */
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        root: { type: 'string' },
        branch: { type: 'string' },
        title: { type: 'string' },
        json: { type: 'boolean' },
      },
      strict: true,
    }));
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.stderr.write(
      'usage: check-repo.mjs [--root <dir>] [--branch <name>] [--title <pr-title>] [--json]\n',
    );
    return 2;
  }
  const root = resolve(typeof values.root === 'string' ? values.root : '.');
  if (!existsSync(root)) {
    process.stderr.write(`no such folder: ${root}\n`);
    return 2;
  }
  const branch = typeof values.branch === 'string' ? values.branch : currentBranch(root);
  const title = typeof values.title === 'string' ? values.title : null;
  const result = checkRepo({ root, branch, title });
  if (values.json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  else if (result.ok) process.stdout.write('repo conventions: pass\n');
  else {
    for (const f of result.failures) {
      process.stderr.write(`${f.file ? `${f.file}: ` : ''}${f.code}: ${f.message}\n`);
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
