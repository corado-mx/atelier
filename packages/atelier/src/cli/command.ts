// The command contract: parse (pure) → preflight (read-only) → run → print. Every command
// returns the same envelope and the same exit codes.

import type { Kit } from '../kit/catalog.ts';
import type { Ports } from '../ports.ts';
import type { CommandLine, FlagName } from './args.ts';
import type { Notice } from './notice.ts';

/** Fixed exit codes. */
export const EXIT = { ok: 0, refused: 1, usage: 2, internal: 3 } as const;

/** One exit code. */
export type ExitCode = (typeof EXIT)[keyof typeof EXIT];

/** What a command can reach. */
export interface Context {
  /** The folder the command runs in. */
  readonly cwd: string;
  /** The machine. */
  readonly ports: Ports;
  /** The kit this CLI ships. */
  readonly kit: Kit;
}

/** What `run` returns. */
export interface Outcome<Data> {
  /** False when a check failed. */
  readonly ok: boolean;
  /** The command's result. */
  readonly data: Data;
  /** Checks that failed. */
  readonly refusals: readonly Notice[];
  /** Things worth knowing that do not fail the command. */
  readonly warnings: readonly Notice[];
}

/** What `parse` returns: the input, or every refusal. */
type Parsed<Input> =
  | { readonly input: Input; readonly refusals: readonly [] }
  | { readonly input: null; readonly refusals: readonly Notice[] };

/** One command. */
export interface Command<Input, Data> {
  /** The name on the command line. */
  readonly name: string;
  /** One line for `--help`. */
  readonly summary: string;
  /** Flags beyond `--json`, `--dry-run` and `--help`. */
  readonly flags: readonly FlagName[];
  /**
   * Turns the command line into input. Pure: reads no file, network or clock.
   * @param line The command line.
   * @returns The input, or every refusal at once.
   */
  parse(line: CommandLine): Parsed<Input>;
  /**
   * Checks the world without writing anything.
   * @param input The parsed input.
   * @param ctx What the command can reach.
   * @returns Every refusal at once; empty to go on.
   */
  preflight(input: Input, ctx: Context): Promise<readonly Notice[]>;
  /**
   * Does the work, or only plans it.
   * @param input The parsed input.
   * @param ctx What the command can reach.
   * @param dryRun True to plan without writing.
   * @returns The outcome.
   */
  run(input: Input, ctx: Context, dryRun: boolean): Promise<Outcome<Data>>;
  /**
   * Renders the outcome for people. Changes nothing.
   * @param outcome The outcome.
   * @returns Text, ending in a new line.
   */
  print(outcome: Outcome<Data>): string;
}

/** The JSON every command prints with `--json`. */
export interface Envelope {
  /** True when the command did what it was asked. */
  readonly ok: boolean;
  /** The command name, or null when none was given. */
  readonly command: string | null;
  /** The command's result, or null when it refused. */
  readonly data: unknown;
  /** Why it refused, or which checks failed. */
  readonly refusals: readonly Notice[];
  /** Things worth knowing. */
  readonly warnings: readonly Notice[];
}

/** A command with its types erased, so the registry can hold every command. */
export interface Runnable {
  /** The name on the command line. */
  readonly name: string;
  /** One line for `--help`. */
  readonly summary: string;
  /** Every flag the command takes. */
  readonly flags: readonly FlagName[];
  /**
   * Parses, checks, runs and prints.
   * @param line The command line.
   * @param ctx What the command can reach.
   * @returns The envelope, the text for people, and the exit code.
   */
  execute(
    line: CommandLine,
    ctx: Context,
  ): Promise<{ envelope: Envelope; text: string; exit: ExitCode }>;
}

/**
 * Wraps a command so it runs the four stages in order.
 * @param command The command.
 * @param common Flags every command takes.
 * @returns The runnable command.
 */
export function runnable<Input, Data>(
  command: Command<Input, Data>,
  common: readonly FlagName[],
): Runnable {
  return {
    name: command.name,
    summary: command.summary,
    flags: [...common, ...command.flags],
    async execute(line, ctx) {
      /** Builds a refusal result. */
      const refuse = (refusals: readonly Notice[], exit: ExitCode) => ({
        envelope: { ok: false, command: command.name, data: null, refusals, warnings: [] },
        text: '',
        exit,
      });
      const parsed = command.parse(line);
      if (parsed.input === null) return refuse(parsed.refusals, EXIT.usage);
      const refusals = await command.preflight(parsed.input, ctx);
      if (refusals.length > 0) {
        // A usage problem that needs the repository to see, such as no provider and no lock.
        const usage = refusals.every((refusal) => refusal.code === 'usage');
        return refuse(refusals, usage ? EXIT.usage : EXIT.refused);
      }
      const outcome = await command.run(parsed.input, ctx, line.switches.has('dry-run'));
      return {
        envelope: {
          ok: outcome.ok,
          command: command.name,
          data: outcome.data,
          refusals: outcome.refusals,
          warnings: outcome.warnings,
        },
        text: command.print(outcome),
        exit: outcome.ok ? EXIT.ok : EXIT.refused,
      };
    },
  };
}
