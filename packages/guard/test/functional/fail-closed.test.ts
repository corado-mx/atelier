import { spawnSync } from 'node:child_process';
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
const PUSH: Case = {
  label: 'push',
  context: 'feature',
  tool: 'shell',
  input: 'git push origin cor-7-login',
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
    [host === 'claude' ? 'hook_event_name' : 'hookEventName']: event,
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

  test('denies a push when git cannot run', async () => {
    const env = { ...guardEnv(box, FEATURE), PATH: box.bin };
    const out = await runBundle(
      ['--host', host],
      preToolInput(host, PUSH, root, box.home),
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
      host === 'claude'
        ? data.hookSpecificOutput?.additionalContext
        : data.injectSteps?.[0]?.systemMessage.systemMessage;
    expect(text).toBe(RULE_CARD);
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
