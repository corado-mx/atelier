import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { HOST_IDS, type HostId } from '../../src/host.ts';
import { RULE_CARD } from '../../src/rules/rule-card.ts';
import { createSandbox, guardEnv, removeSandbox, runBundle, type Sandbox } from '../src/bundle.ts';
import { preToolInput, readVerdict, type Case, type CorpusContext } from '../src/corpus.ts';
import { hookOutput } from '../src/output.ts';

const FEATURE: CorpusContext = {
  branch: 'cor-7-login',
  gitleaks: 'clean',
  ghLogin: 'dev',
  account: 'dev',
};
const COMMIT: Case = {
  label: 'commit',
  context: 'feature',
  tool: 'shell',
  input: 'git commit -m wip',
  denies: [],
};

let box: Sandbox;
let root: string;

beforeAll(() => {
  box = createSandbox({ feature: FEATURE });
  root = box.repos['feature'] ?? '';
});

afterAll(() => {
  removeSandbox(box);
});

/**
 * Builds a hook input for a non-tool event.
 * @param host The host.
 * @param event The event.
 * @param extra More fields.
 * @returns The stdin JSON.
 */
function eventInput(host: HostId, event: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    [host !== 'antigravity' ? 'hook_event_name' : 'hookEventName']: event,
    cwd: root,
    ...extra,
  });
}

describe.each(HOST_IDS)('the bundle on %s', (host) => {
  test('denies when the input is not JSON', async () => {
    const out = await runBundle(['--host', host], 'not json', root, guardEnv(box, FEATURE));
    expect(readVerdict(host, out).denied).toBe(true);
  });

  test('denies when stdin is empty', async () => {
    const out = await runBundle(['--host', host], '', root, guardEnv(box, FEATURE));
    expect(readVerdict(host, out).denied).toBe(true);
  });

  test('denies a commit when gitleaks is not installed', async () => {
    const stdin = preToolInput(host, COMMIT, root, box.home);
    const out = await runBundle(['--host', host], stdin, root, guardEnv(box, FEATURE, false));
    const verdict = readVerdict(host, out);
    expect(verdict.rules).toEqual(['no-secrets-in-commits']);
    expect(verdict.reason).toContain('Install gitleaks');
  });

  test('denies a push when git cannot run', async () => {
    const env = { ...guardEnv(box, FEATURE), PATH: box.bin };
    const push: Case = { ...COMMIT, input: 'git push origin cor-7-login' };
    const out = await runBundle(
      ['--host', host],
      preToolInput(host, push, root, box.home),
      root,
      env,
    );
    expect(readVerdict(host, out).denied).toBe(true);
  });

  test('injects the rule card at session start', async () => {
    const out = await runBundle(
      ['--host', host],
      eventInput(host, 'SessionStart'),
      root,
      guardEnv(box, FEATURE),
    );
    const data = hookOutput(out.stdout);
    const text =
      host !== 'antigravity'
        ? data.hookSpecificOutput?.additionalContext
        : data.injectSteps?.[0]?.systemMessage.systemMessage;
    expect(text).toBe(RULE_CARD);
  });

  test('blocks the first stop while a touched package fails its unit tests, then lets the next stop through', async () => {
    const pkg = join(root, 'packages', `web-${host}`);
    mkdirSync(pkg, { recursive: true });
    const script = 'node -e "process.exit(1)"';
    writeFileSync(
      join(pkg, 'package.json'),
      JSON.stringify({ name: `web-${host}`, scripts: { 'test:unit': script } }),
    );
    try {
      const first = await runBundle(
        ['--host', host],
        eventInput(host, 'Stop'),
        root,
        guardEnv(box, FEATURE),
      );
      const firstData = hookOutput(first.stdout);
      expect(firstData.decision).toBe(host !== 'antigravity' ? 'block' : 'continue');
      expect(firstData.reason).toContain(`npm run test:unit in packages/web-${host} failed`);
      const repeat =
        host !== 'antigravity' ? { stop_hook_active: true } : { continuationActive: true };
      const second = await runBundle(
        ['--host', host],
        eventInput(host, 'Stop', repeat),
        root,
        guardEnv(box, FEATURE),
      );
      expect(second.stdout).toBe(host !== 'antigravity' ? '' : '{"decision":"stop"}\n');
    } finally {
      spawnSync('rm', ['-rf', pkg]);
    }
  });
});

test('a guard file that cannot load exits non-zero, which the onFailure: block registration turns into a block', () => {
  const out = spawnSync(process.execPath, [join(root, 'missing-guard.mjs'), '--host', 'claude'], {
    input: '{}',
    encoding: 'utf8',
  });
  expect(out.status).not.toBe(0);
  expect(out.status).not.toBe(2);
});
