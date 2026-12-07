import { describe, expect, test } from 'vitest';
import { runGuard } from '../../src/guard.ts';
import { HOST_IDS } from '../../src/host.ts';
import { RULES } from '../../src/rules/table.ts';
import { CASES, CORPUS, hostRuns, PAIRS, preToolInput, readVerdict } from '../src/corpus.ts';
import { fakeMachine } from '../src/fake-ports.ts';

const ROOT = '/work/repo';
const HOME = '/home/dev';

describe('the corpus', () => {
  test('pairs every deny rule with at least three harmless near-twins', () => {
    const denyRules = RULES.filter((rule) => rule.event === 'PreToolUse').map((rule) => rule.id);
    for (const id of denyRules) {
      expect(PAIRS.filter((pair) => pair.rule === id).length, id).toBeGreaterThanOrEqual(3);
    }
  });

  test('names only rules and contexts that exist', () => {
    const ids = new Set([...RULES.map((rule) => rule.id), 'unreadable-command']);
    for (const item of CASES) {
      expect(CORPUS.contexts[item.context], item.label).toBeDefined();
      for (const id of item.denies) expect(ids.has(id), `${item.label}: ${id}`).toBe(true);
    }
  });
});

for (const host of HOST_IDS) {
  describe(`replay through ${host} input, with fakes`, () => {
    test.each(
      CASES.filter((item) => hostRuns(host, item)).map((item) => [item.label, item] as const),
    )('%s', (_label, item) => {
      const context = CORPUS.contexts[item.context];
      if (context === undefined) throw new Error(`no context ${item.context}`);
      const machine = fakeMachine(context, ROOT, HOME);
      const out = runGuard(['--host', host], preToolInput(host, item, ROOT, HOME), machine.ports);
      const verdict = readVerdict(host, out);
      expect(machine.unexpected).toEqual([]);
      expect(verdict.rules, verdict.reason).toEqual(item.denies);
      expect(verdict.denied).toBe(item.denies.length > 0);
    });
  });
}
