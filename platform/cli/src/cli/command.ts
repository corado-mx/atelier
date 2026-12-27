// The command contract: parse (pure) → preflight (read-only) → run → print. Every command
// returns the same JSON envelope and the same exit codes.

import type { Ports } from '../ports.ts';
import type { CommandLine, FlagName } from './args.ts';
import type { Notice } from './notice.ts';

/** Fixed exit codes matching the Atelier contract: 0 ok, 1 error, 2 usage, 3 blocked by a gate. */
export const EXIT = { ok: 0, error: 1, usage: 2, blocked: 3 } as const;

/** One exit code. */
export type ExitCode = (typeof EXIT)[keyof typeof EXIT];

/** What a command can reach. */
export interface Context {
  /** The folder the command runs in. */
  readonly cwd: string;
  /** The platform ports. */
  readonly ports: Ports;
}

/** What `run` returns. */
export interface Outcome<Data> {
  /** False when the operation or a check failed. */
  readonly ok: boolean;
  /** The domain object(s) produced by the command. */
  readonly data: Data;
  /** Refusals or operational failures. */
  readonly refusals: readonly Notice[];
  /** Non-fatal warnings. */
  readonly warnings: readonly Notice[];
}

/** What `parse` returns: the input, or every refusal. */
type Parsed<Input> =
  | { readonly input: Input; readonly refusals: readonly [] }
  | { readonly input: null; readonly refusals: readonly Notice[] };

/** One CLI command. */
export interface Command<Input, Data> {
  /** The command name on the command line. */
  readonly name: string;
  /** Usage signature shown in `--help`. */
  readonly usage: string;
  /** One-line summary for `--help`. */
  readonly summary: string;
  /** Flags beyond `--json`, `--dry-run`, and `--help`. */
  readonly flags: readonly FlagName[];
  /**
   * Turns the command line into typed input. Pure: reads no file, network, or clock.
   * @param line The tokenized command line.
   * @returns The input, or every usage refusal at once.
   */
  parse(line: CommandLine): Parsed<Input>;
  /**
   * Checks preconditions without changing state.
   * @param input Parsed input.
   * @param ctx Command context.
   * @returns Every refusal at once; empty to proceed.
   */
  preflight(input: Input, ctx: Context): Promise<readonly Notice[]>;
  /**
   * Executes the command, or plans it when `dryRun` is true.
   * @param input Parsed input.
   * @param ctx Command context.
   * @param dryRun True to plan without mutating anything.
   * @returns The outcome.
   */
  run(input: Input, ctx: Context, dryRun: boolean): Promise<Outcome<Data>>;
  /**
   * Renders the outcome for people. Changes nothing.
   * @param outcome The outcome.
   * @returns Text ending in a newline.
   */
  print(outcome: Outcome<Data>): string;
}

/** The JSON envelope every command prints with `--json`. */
export interface Envelope {
  /** True when the command succeeded. */
  readonly ok: boolean;
  /** The command name, or null when none was given. */
  readonly command: string | null;
  /** The command's domain result, or null when refused before `run`. */
  readonly data: unknown;
  /** Why it refused or failed. */
  readonly refusals: readonly Notice[];
  /** Non-fatal warnings. */
  readonly warnings: readonly Notice[];
}

/** A command with its generic types erased for the registry. */
export interface Runnable {
  /** The command name on the command line. */
  readonly name: string;
  /** Usage signature shown in `--help`. */
  readonly usage: string;
  /** One-line summary for `--help`. */
  readonly summary: string;
  /** Every flag the command accepts. */
  readonly flags: readonly FlagName[];
  /**
   * Runs parse, preflight, run, and print in order.
   * @param line Tokenized command line.
   * @param ctx Command context.
   * @returns Envelope, human text, and exit code.
   */
  execute(
    line: CommandLine,
    ctx: Context,
  ): Promise<{ envelope: Envelope; text: string; exit: ExitCode }>;
}

/**
 * Wraps a command so it executes its four stages in order.
 * @param command The command definition.
 * @param common Flags every command accepts.
 * @returns The runnable command.
 */
export function runnable<Input, Data>(
  command: Command<Input, Data>,
  common: readonly FlagName[],
): Runnable {
  return {
    name: command.name,
    usage: command.usage,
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
      if (refusals.length > 0) return refuse(refusals, EXIT.error);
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
        exit: outcome.ok ? EXIT.ok : EXIT.error,
      };
    },
  };
}
