import { fc, test as fcTest } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import { runGuard } from '../../src/guard.ts';
import { HOST_IDS } from '../../src/host.ts';
import { CORPUS, PAIRS, preToolInput, readVerdict, type Case } from '../src/corpus.ts';
import { fakeMachine } from '../src/fake-ports.ts';

const ROOT = '/work/repo';
const HOME = '/home/dev';

/** Harmless commands to chain around a deny. */
// Not `cd`: it changes what a relative path means, such as `cd sub && rm -rf .`.
const HARMLESS = ['ls -la', 'git status', 'pnpm test', 'echo done', 'true'];

/** Shell operators that chain two commands. */
const CHAINS = [' && ', ' || ', '; ', ' | ', '\n', ' & '];

/** Shell denies from the corpus. */
const SHELL_DENIES = PAIRS.filter((pair) => pair.deny.tool === 'shell').map((pair) => pair.deny);

/**
 * Runs a command through the guard in a case's context.
 * @param host The host.
 * @param item The case whose context to use.
 * @param command The command line.
 * @returns Rule ids that denied it.
 */
function deniedBy(host: (typeof HOST_IDS)[number], item: Case, command: string): readonly string[] {
  const context = CORPUS.contexts[item.context];
  if (context === undefined) throw new Error(`no context ${item.context}`);
  const machine = fakeMachine(context, ROOT, HOME);
  const out = runGuard(
    ['--host', host],
    preToolInput(host, { ...item, input: command }, ROOT, HOME),
    machine.ports,
  );
  return readVerdict(host, out).rules;
}

/**
 * Single-quotes text for a shell.
 * @param text The text.
 * @returns The quoted text.
 */
function quote(text: string): string {
  return `'${text.replaceAll("'", "'\\''")}'`;
}

describe('a deny holds wherever the command sits', () => {
  fcTest.prop([
    fc.constantFrom(...HOST_IDS),
    fc.constantFrom(...SHELL_DENIES),
    fc.constantFrom(...HARMLESS),
    fc.constantFrom(...CHAINS),
    fc.boolean(),
  ])('chained before or after a harmless command', (host, item, harmless, chain, denyFirst) => {
    const command = denyFirst
      ? `${item.input}${chain}${harmless}`
      : `${harmless}${chain}${item.input}`;
    expect(deniedBy(host, item, command)).toEqual(expect.arrayContaining([...item.denies]));
  });

  fcTest.prop([
    fc.constantFrom(...HOST_IDS),
    fc.constantFrom(...SHELL_DENIES),
    fc.constantFrom('bash -c', 'sh -c', 'bash -lc', 'env CI=1 bash -c', 'timeout 30 sh -c'),
  ])('wrapped in a shell', (host, item, wrapper) => {
    expect(deniedBy(host, item, `${wrapper} ${quote(item.input)}`)).toEqual(
      expect.arrayContaining([...item.denies]),
    );
  });

  fcTest.prop([fc.constantFrom(...HOST_IDS), fc.string({ maxLength: 120 })])(
    'any text gets an answer the host reads, never a crash',
    (host, text) => {
      const item: Case = {
        label: 'fuzz',
        context: 'feature',
        tool: 'shell',
        input: text,
        denies: [],
      };
      const context = CORPUS.contexts['feature'];
      if (context === undefined) throw new Error('no feature context');
      const machine = fakeMachine(context, ROOT, HOME);
      const out = runGuard(['--host', host], preToolInput(host, item, ROOT, HOME), machine.ports);
      expect(() => readVerdict(host, out)).not.toThrow();
    },
  );
});
