// Runs the exact command Codex registers, through a shell, from a monorepo package folder: Codex
// gives project hooks no project folder variable, so the command must find the root itself.

import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { CODEX_GUARD_COMMAND } from '../../src/registrations.ts';
import { readVerdict } from '../src/corpus.ts';

/** The bundle under test. */
const BUNDLE = join(import.meta.dirname, '..', '..', '..', '..', '.atelier', 'guard.mjs');

let sandbox = '';
let repo = '';
let pkg = '';
let env: NodeJS.ProcessEnv = {};

beforeAll(() => {
  sandbox = mkdtempSync(join(tmpdir(), 'atelier-codex-command-'));
  repo = join(sandbox, 'repo');
  pkg = join(repo, 'packages', 'api');
  mkdirSync(pkg, { recursive: true });
  mkdirSync(join(repo, '.atelier'));
  copyFileSync(BUNDLE, join(repo, '.atelier', 'guard.mjs'));
  const git = spawnSync('git', ['init', '-q', repo], { encoding: 'utf8' });
  expect(git.status, git.stderr).toBe(0);
  const gitDir = dirname(
    spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim(),
  );
  env = {
    PATH: [dirname(process.execPath), gitDir, '/usr/bin', '/bin'].join(':'),
    HOME: join(sandbox, 'home'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: join(sandbox, 'home', '.gitconfig'),
  };
});

afterAll(() => {
  // Only the sandbox this file created.
  if (sandbox.startsWith(join(tmpdir(), 'atelier-codex-command-'))) {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

/**
 * Runs the registered command through `sh` from the package folder.
 * @param input The hook input.
 * @returns What the guard printed and its exit code.
 */
function runCommand(input: Record<string, unknown>) {
  const out = spawnSync('sh', ['-c', CODEX_GUARD_COMMAND], {
    cwd: pkg,
    env,
    input: JSON.stringify({ cwd: pkg, session_id: 's', turn_id: 't', ...input }),
    encoding: 'utf8',
  });
  return { stdout: out.stdout, stderr: out.stderr, exitCode: out.status ?? -1 };
}

test('finds the root guard from a package folder and denies a secret print', () => {
  const out = runCommand({
    hook_event_name: 'PreToolUse',
    tool_name: 'Bash',
    tool_input: { command: 'printenv' },
  });
  expect(readVerdict('codex', out)).toMatchObject({ denied: true, rules: ['no-printing-secrets'] });
});

test('denies an apply_patch that edits the hook settings', () => {
  const out = runCommand({
    hook_event_name: 'PreToolUse',
    tool_name: 'apply_patch',
    tool_input: {
      command: '*** Begin Patch\n*** Update File: ../../.codex/hooks.json\n+x\n*** End Patch\n',
    },
  });
  expect(readVerdict('codex', out)).toMatchObject({
    denied: true,
    rules: ['guard-self-protection'],
  });
});

test('lets a harmless command through', () => {
  const out = runCommand({
    hook_event_name: 'PreToolUse',
    tool_name: 'Bash',
    tool_input: { command: 'ls' },
  });
  expect(readVerdict('codex', out).denied).toBe(false);
});
