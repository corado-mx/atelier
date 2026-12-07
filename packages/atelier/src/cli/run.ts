// Runs one command line: picks the command, runs its stages and renders the result. Every
// failure ends in the envelope and a fixed exit code; nothing escapes as a stack trace.

import { FLAGS, readCommandLine, type FlagName } from './args.ts';
import { EXIT, type Context, type Envelope, type ExitCode, type Runnable } from './command.ts';
import { printable, type Notice } from './notice.ts';

/** What the CLI prints and how it exits. */
export interface CliResult {
  /** Text for standard output. */
  readonly stdout: string;
  /** Text for standard error. */
  readonly stderr: string;
  /** The exit code. */
  readonly exit: ExitCode;
}

/**
 * Renders the help text.
 * @param commands The commands.
 * @returns The text.
 */
function help(commands: readonly Runnable[]): string {
  const lines = [
    'Usage: npx @corado-mx/atelier@<version> <command> [flags]',
    '',
    'Run the scoped package at a pinned version. Plain `npx atelier` is right only in a repository',
    'that has @corado-mx/atelier as a devDependency: the unscoped `atelier` package on npm belongs',
    'to someone else.',
    '',
    'Commands:',
  ];
  for (const command of commands) lines.push(`  ${command.name.padEnd(10)} ${command.summary}`);
  lines.push('', 'Flags:');
  for (const [name, spec] of Object.entries(FLAGS)) {
    lines.push(`  --${name.padEnd(12)} ${spec.help}`);
  }
  lines.push(
    '',
    'Exit codes: 0 success, 1 refused or a check failed, 2 usage error, 3 internal error.',
  );
  return `${lines.join('\n')}\n`;
}

/**
 * Renders notices for people.
 * @param label `refused` or `warning`.
 * @param notices The notices.
 * @returns One line each.
 */
function noticeLines(label: string, notices: readonly Notice[]): string {
  return notices
    .map((notice) => `${label}: ${printable(notice.message)} [${printable(notice.code)}]\n`)
    .join('');
}

/**
 * Renders an envelope for the chosen output.
 * @param envelope The envelope.
 * @param text The command's own text.
 * @param json True for `--json`.
 * @param exit The exit code.
 * @returns What to print.
 */
function render(envelope: Envelope, text: string, json: boolean, exit: ExitCode): CliResult {
  if (json) return { stdout: `${JSON.stringify(envelope, null, 2)}\n`, stderr: '', exit };
  return {
    stdout: text,
    stderr: noticeLines('refused', envelope.refusals) + noticeLines('warning', envelope.warnings),
    exit,
  };
}

/**
 * Runs the CLI.
 * @param argv Arguments after the program name.
 * @param ctx What commands can reach.
 * @param commands The commands.
 * @returns What to print and the exit code.
 */
export async function runCli(
  argv: readonly string[],
  ctx: Context,
  commands: readonly Runnable[],
): Promise<CliResult> {
  /** Finds a command by name. */
  const find = (name: string): Runnable | undefined => commands.find((c) => c.name === name);
  const line = readCommandLine(argv, (name): readonly FlagName[] | undefined => find(name)?.flags);
  // The parsed switch decides; only a command line that did not parse falls back to the raw text.
  const json = line.refusals.length === 0 ? line.switches.has('json') : argv.includes('--json');
  const command = line.command === undefined ? undefined : find(line.command);
  if (line.switches.has('help') && line.refusals.length === 0) {
    return { stdout: help(commands), stderr: '', exit: EXIT.ok };
  }
  const refusals = [...line.refusals];
  if (line.command === undefined) refusals.push({ code: 'usage', message: 'name a command' });
  else if (command === undefined) {
    refusals.push({ code: 'usage', message: `unknown command "${line.command}"` });
  }
  if (command === undefined || refusals.length > 0) {
    const envelope = {
      ok: false,
      command: line.command ?? null,
      data: null,
      refusals,
      warnings: [],
    };
    const rendered = render(envelope, '', json, EXIT.usage);
    return json ? rendered : { ...rendered, stderr: `${rendered.stderr}${help(commands)}` };
  }
  try {
    const { envelope, text, exit } = await command.execute(line, ctx);
    return render(envelope, text, json, exit);
  } catch (error) {
    return internalFailure(argv, error, command.name);
  }
}

/**
 * Renders an error no command could handle: exit 3, in the envelope when `--json` was given.
 * @param argv Arguments after the program name.
 * @param error What was thrown.
 * @param command The command name, when known.
 * @returns What to print and the exit code.
 */
export function internalFailure(
  argv: readonly string[],
  error: unknown,
  command: string | null = null,
): CliResult {
  const message = error instanceof Error ? error.message : String(error);
  const envelope = {
    ok: false,
    command: command ?? argv.find((arg) => !arg.startsWith('-')) ?? null,
    data: null,
    refusals: [{ code: 'internal', message }],
    warnings: [],
  };
  return render(envelope, '', argv.includes('--json'), EXIT.internal);
}
