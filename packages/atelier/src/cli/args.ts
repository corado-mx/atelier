// The one adapter over Node's `parseArgs`. It reads the command line in token mode and reports
// every problem at once, because no strict parser collects more than the first error. The flag
// registry fixes each flag's kind, so a flag means the same in every command.

import { parseArgs } from 'node:util';
import type { Notice } from './notice.ts';

/** One flag's kind. */
interface FlagSpec {
  /** `boolean` for a switch, `string` for a flag that takes a value. */
  readonly type: 'boolean' | 'string';
  /** True when the flag may repeat. */
  readonly multiple: boolean;
  /** One line for `--help`. */
  readonly help: string;
}

/** Every flag the CLI knows, with the same kind in every command. */
export const FLAGS = {
  json: { type: 'boolean', multiple: false, help: 'print one JSON envelope' },
  'dry-run': { type: 'boolean', multiple: false, help: 'print the plan and change nothing' },
  help: { type: 'boolean', multiple: false, help: 'print this help' },
  profile: {
    type: 'string',
    multiple: false,
    help: 'the repository type: platform, app-ts, app-python or ops',
  },
  claude: { type: 'boolean', multiple: false, help: 'install for Claude Code' },
  antigravity: { type: 'boolean', multiple: false, help: 'install for Antigravity' },
  codex: { type: 'boolean', multiple: false, help: 'install for Codex' },
  add: {
    type: 'string',
    multiple: true,
    help: 'add a skill, or <provider>:<skill> for one provider (repeatable)',
  },
  remove: {
    type: 'string',
    multiple: true,
    help: 'leave out a skill, or <provider>:<skill> for one provider (repeatable)',
  },
} as const satisfies Readonly<Record<string, FlagSpec>>;

/** A flag name. */
export type FlagName = keyof typeof FLAGS;

/** Flags every command takes. */
export const COMMON_FLAGS: readonly FlagName[] = ['json', 'dry-run', 'help'];

/** The command line, read but not yet checked against a command. */
export interface CommandLine {
  /** The command name, when one was given. */
  readonly command: string | undefined;
  /** Switches that were set. */
  readonly switches: ReadonlySet<FlagName>;
  /** Values of flags that take one, in order. */
  readonly values: ReadonlyMap<FlagName, readonly string[]>;
  /** Every problem found, all at once. */
  readonly refusals: readonly Notice[];
}

/**
 * Tells whether a name is a known flag.
 * @param name A flag name without dashes.
 * @returns True for a flag in the registry.
 */
function isFlag(name: string): name is FlagName {
  return Object.hasOwn(FLAGS, name);
}

/**
 * Reads the command line.
 * @param argv Arguments after the program name.
 * @param allowed Flags the named command takes, or undefined to accept every known flag.
 * @returns The command, flags and every refusal.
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
  let command: string | undefined;
  for (const token of tokens) {
    if (token.kind === 'option-terminator') continue;
    if (token.kind === 'positional') {
      if (command === undefined) command = token.value;
      else refusals.push(usage(`unexpected argument "${token.value}"`));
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
  return { command, switches, values, refusals };
}

/**
 * Builds a usage refusal.
 * @param message What is wrong.
 * @returns The refusal.
 */
function usage(message: string): Notice {
  return { code: 'usage', message };
}
