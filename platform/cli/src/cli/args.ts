// The one adapter over Node's `parseArgs`. Reads the command line in token mode and reports
// every problem at once. Mirrors `packages/atelier/src/cli/args.ts` with positional argument
// support for subcommands such as `flag set <name> on|off`.

import { parseArgs } from 'node:util';
import type { Notice } from './notice.ts';

/** One flag's specification. */
interface FlagSpec {
  /** `boolean` for a switch, `string` for a flag that takes a value. */
  readonly type: 'boolean' | 'string';
  /** True when the flag may repeat. */
  readonly multiple: boolean;
  /** One line for `--help`. */
  readonly help: string;
}

/** Every flag the platform CLI knows, with the same kind in every command. */
export const FLAGS = {
  json: { type: 'boolean', multiple: false, help: 'print one JSON envelope' },
  'dry-run': { type: 'boolean', multiple: false, help: 'print the plan and change nothing' },
  help: { type: 'boolean', multiple: false, help: 'print this help' },
  env: { type: 'string', multiple: false, help: 'target environment name (e.g. candidate)' },
  manifest: { type: 'string', multiple: false, help: 'path to the release manifest JSON file' },
} as const satisfies Readonly<Record<string, FlagSpec>>;

/** A flag name. */
export type FlagName = keyof typeof FLAGS;

/** Flags every command takes. */
export const COMMON_FLAGS: readonly FlagName[] = ['json', 'dry-run', 'help'];

/** The command line, read but not yet validated by the target command. */
export interface CommandLine {
  /** The command name, when one was given. */
  readonly command: string | undefined;
  /** Positional arguments after the command name. */
  readonly positionals: readonly string[];
  /** Switches that were set. */
  readonly switches: ReadonlySet<FlagName>;
  /** Values of flags that take one, in order. */
  readonly values: ReadonlyMap<FlagName, readonly string[]>;
  /** Every problem found while tokenizing flags, all at once. */
  readonly refusals: readonly Notice[];
}

/**
 * Tells whether a name is a known flag.
 * @param name Flag name without leading dashes.
 * @returns True for a flag in the registry.
 */
function isFlag(name: string): name is FlagName {
  return Object.hasOwn(FLAGS, name);
}

/**
 * Builds a usage refusal.
 * @param message What is wrong.
 * @returns The refusal.
 */
function usage(message: string): Notice {
  return { code: 'usage', message };
}

/**
 * Reads the command line.
 * @param argv Arguments after the program name.
 * @param allowed Flags the named command takes, or undefined to accept every known flag.
 * @returns The command, positionals, flags, and every refusal.
 */
export function readCommandLine(
  argv: readonly string[],
  allowed: (command: string) => readonly FlagName[] | undefined,
): CommandLine {
  const options = Object.fromEntries(
    Object.entries(FLAGS).map(([name, spec]) => [name, { type: spec.type }]),
  );
  const { tokens } = parseArgs({
    args: [...argv],
    options,
    strict: false,
    allowPositionals: true,
    tokens: true,
  });
  const refusals: Notice[] = [];
  const switches = new Set<FlagName>();
  const values = new Map<FlagName, string[]>();
  const positionals: string[] = [];
  let command: string | undefined;
  for (const token of tokens) {
    if (token.kind === 'option-terminator') continue;
    if (token.kind === 'positional') {
      if (command === undefined) command = token.value;
      else positionals.push(token.value);
      continue;
    }
    const name = token.name;
    if (!isFlag(name)) {
      refusals.push(usage(`unknown flag ${token.rawName}`));
      continue;
    }
    const spec: FlagSpec = FLAGS[name];
    if (spec.type === 'boolean') {
      if (token.inlineValue === true) refusals.push(usage(`${token.rawName} takes no value`));
      else switches.add(name);
      continue;
    }
    const value = token.value;
    if (value === undefined || value === '' || (!token.inlineValue && value.startsWith('-'))) {
      refusals.push(usage(`${token.rawName} needs a value`));
      continue;
    }
    const seen = values.get(name) ?? [];
    if (!spec.multiple && seen.length > 0) refusals.push(usage(`${token.rawName} may appear once`));
    values.set(name, [...seen, value]);
  }
  const takes = command === undefined ? undefined : allowed(command);
  if (takes !== undefined && command !== undefined) {
    for (const name of [...switches, ...values.keys()]) {
      if (!takes.includes(name)) refusals.push(usage(`${command} does not take --${name}`));
    }
  }
  return { command, positionals, switches, values, refusals };
}
