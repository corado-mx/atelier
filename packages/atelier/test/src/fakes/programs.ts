// Fake programs. Each test names the programs it expects and their answers; any other call
// throws, so a command cannot run something the test did not plan for.

import type { Programs } from '../../../src/ports.ts';

/** An answer for one program: its output, or `missing` when it is not installed. */
export type Answer = { readonly stdout: string; readonly status?: number } | 'missing';

/**
 * Builds fake programs.
 * @param answers Answers by program name.
 * @returns The fake.
 */
export function fakePrograms(answers: Readonly<Record<string, Answer>> = {}): Programs {
  return {
    run(program, args) {
      const answer = answers[program];
      if (answer === undefined) {
        throw new Error(`fake programs: no answer for ${program} ${args.join(' ')}`);
      }
      if (answer === 'missing')
        return { status: null, stdout: '', error: `spawn ${program} ENOENT` };
      return { status: answer.status ?? 0, stdout: answer.stdout, error: undefined };
    },
  };
}
