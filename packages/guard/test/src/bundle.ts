// Runs the committed bundle, `.atelier/guard.mjs`, as a host would: a child process with the hook
// input on stdin, in a real git repository, with fake gitleaks and gh programs on PATH.

import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Rendered } from '../../src/host.ts';
import type { CorpusContext } from './corpus.ts';

/** The bundle under test. */
const BUNDLE = join(import.meta.dirname, '..', '..', '..', '..', '.atelier', 'guard.mjs');

/** A temporary home with fake programs and one repository per context. */
export interface Sandbox {
  /** The temporary folder holding everything. */
  readonly dir: string;
  /** The home folder. */
  readonly home: string;
  /** The folder with the fake programs. */
  readonly bin: string;
  /** Repository roots by context name. */
  readonly repos: Readonly<Record<string, string>>;
  /** The folder holding the real git. */
  readonly gitDir: string;
}

/** The fake gitleaks: exits with FAKE_GITLEAKS_EXIT. */
const FAKE_GITLEAKS = '#!/bin/sh\nexit "${FAKE_GITLEAKS_EXIT:-0}"\n';

/** The fake gh: answers `gh auth status` with FAKE_GH_LOGIN as the active account. */
const FAKE_GH = `#!/bin/sh
if [ "$*" = "api user --jq .login" ]; then
  printf '%s\n' "$FAKE_GH_LOGIN"
  exit 0
fi
if [ "$1 $2" = "auth status" ]; then
  printf '{"hosts":{"github.com":[{"login":"%s","active":true,"state":"success"}]}}' "$FAKE_GH_LOGIN"
  exit 0
fi
echo "fake gh: unexpected call: $*" >&2
exit 1
`;

/**
 * Runs git and fails the test when it fails.
 * @param cwd Where to run.
 * @param env Environment.
 * @param args git arguments.
 */
function git(cwd: string, env: NodeJS.ProcessEnv, ...args: string[]): void {
  const result = spawnSync('git', args, { cwd, env, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
}

/**
 * Builds the environment the guard runs with: only the sandbox's programs, home and git config.
 * @param box The sandbox.
 * @param context The repository state, for the fakes.
 * @param withGitleaks False to leave gitleaks off PATH.
 * @returns The environment.
 */
export function guardEnv(
  box: Sandbox,
  context: CorpusContext,
  withGitleaks = true,
): NodeJS.ProcessEnv {
  const bin = withGitleaks ? box.bin : join(box.dir, 'bin-no-gitleaks');
  return {
    PATH: [bin, dirname(process.execPath), box.gitDir].join(':'),
    HOME: box.home,
    GIT_CONFIG_GLOBAL: join(box.home, '.gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
    LANG: 'C',
    FAKE_GITLEAKS_EXIT: context.gitleaks === 'leak' ? '1' : '0',
    FAKE_GH_LOGIN: context.ghLogin,
  };
}

/**
 * Creates a sandbox with one committed repository per context.
 * @param contexts Contexts by name.
 * @returns The sandbox; remove it with {@link removeSandbox}.
 */
export function createSandbox(contexts: Readonly<Record<string, CorpusContext>>): Sandbox {
  const dir = mkdtempSync(join(tmpdir(), 'atelier-guard-'));
  const home = join(dir, 'home');
  const bin = join(dir, 'bin');
  const noGitleaks = join(dir, 'bin-no-gitleaks');
  for (const folder of [home, bin, noGitleaks]) mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(home, '.gitconfig'),
    '[user]\n\tname = Replay\n\temail = replay@example.invalid\n',
  );
  for (const [folder, name, text] of [
    [bin, 'gitleaks', FAKE_GITLEAKS],
    [bin, 'gh', FAKE_GH],
    [noGitleaks, 'gh', FAKE_GH],
  ] as const) {
    writeFileSync(join(folder, name), text);
    chmodSync(join(folder, name), 0o755);
  }
  const which = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' });
  const gitDir = dirname(which.stdout.trim());
  const repos: Record<string, string> = {};
  for (const [name, context] of Object.entries(contexts)) {
    const root = join(dir, 'repos', name);
    mkdirSync(root, { recursive: true });
    const env = guardEnv({ dir, home, bin, repos, gitDir }, context);
    git(root, env, 'init', '--quiet', '--initial-branch=main');
    writeFileSync(
      join(root, 'atelier.config.json'),
      JSON.stringify({ github: { account: context.account } }),
    );
    writeFileSync(join(root, 'README.md'), '# replay\n');
    git(root, env, 'add', '--all');
    git(root, env, 'commit', '--quiet', '--message', 'init');
    git(root, env, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    git(root, env, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
    if (context.branch === null) git(root, env, 'checkout', '--quiet', '--detach');
    else if (context.branch !== 'main') git(root, env, 'checkout', '--quiet', '-b', context.branch);
    repos[name] = root;
  }
  return { dir, home, bin, repos, gitDir };
}

/**
 * Removes a sandbox.
 * @param box The sandbox.
 */
export function removeSandbox(box: Sandbox): void {
  rmSync(box.dir, { recursive: true, force: true });
}

/**
 * Runs the bundle once.
 * @param args Guard arguments, such as `--host claude`.
 * @param stdin Hook input.
 * @param cwd Working folder of the process.
 * @param env Environment.
 * @returns What it printed and its exit code.
 */
export function runBundle(
  args: readonly string[],
  stdin: string,
  cwd: string,
  env: NodeJS.ProcessEnv,
): Promise<Rendered> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [BUNDLE, ...args], { cwd, env });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ stdout, stderr, exitCode: code ?? -1 });
    });
    child.stdin.end(stdin);
  });
}
