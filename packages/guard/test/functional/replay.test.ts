import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { HOST_IDS } from '../../src/host.ts';
import { createSandbox, guardEnv, removeSandbox, runBundle, type Sandbox } from '../src/bundle.ts';
import { CASES, CORPUS, hostRuns, preToolInput, readVerdict } from '../src/corpus.ts';

let box: Sandbox;

beforeAll(() => {
  box = createSandbox(CORPUS.contexts);
});

afterAll(() => {
  removeSandbox(box);
});

for (const host of HOST_IDS) {
  describe(`replay through the bundle with ${host} input`, () => {
    test.concurrent.each(
      CASES.filter((item) => hostRuns(host, item)).map((item) => [item.label, item] as const),
    )('%s', async (_label, item) => {
      const context = CORPUS.contexts[item.context];
      const root = box.repos[item.context];
      if (context === undefined || root === undefined)
        throw new Error(`no context ${item.context}`);
      const stdin = preToolInput(host, item, root, box.home);
      const out = await runBundle(['--host', host], stdin, root, guardEnv(box, context));
      const verdict = readVerdict(host, out);
      expect(verdict.rules, verdict.reason).toEqual(item.denies);
      expect(verdict.denied).toBe(item.denies.length > 0);
    });
  });
}
