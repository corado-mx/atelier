#!/usr/bin/env node
// Runs `node --test` on the files a glob matches, and fails when it matches none, because
// `node --test` exits 0 when no file matches.
// Usage: node scripts/run-tests.mjs <glob>
// Exit codes: the test run's exit code, 1 when no file matches, 2 usage error.

import { spawnSync } from 'node:child_process';
import { globSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/**
 * Runs the command line and returns the exit code.
 * @param {string[]} argv Arguments after the script name.
 * @returns {number} Exit code.
 */
export function main(argv) {
  if (argv.length !== 1) {
    process.stderr.write('usage: run-tests.mjs <glob>\n');
    return 2;
  }
  const files = globSync(argv[0]).sort();
  if (files.length === 0) {
    process.stderr.write(`no test files match ${argv[0]}\n`);
    return 1;
  }
  // Inside another test run, NODE_TEST_CONTEXT makes the child report to its parent and exit 0.
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const run = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit', env });
  return run.status ?? 1;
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
