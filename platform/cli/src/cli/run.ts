// Runs one command line: picks the command, runs its stages, and renders the result. Every
// failure ends in the envelope and a fixed exit code; nothing escapes as a stack trace.

import { EVENT_KINDS } from '../domain.ts';
import { FLAGS, readCommandLine, type FlagName } from './args.ts';
import { EXIT, type Context, type Envelope, type ExitCode, type Runnable } from './command.ts';
import type { Notice } from './notice.ts';

/** What the CLI prints and how it exits. */
export interface CliResult {
  /** Standard output text. */
  readonly stdout: string;
  /** Standard error text. */
  readonly stderr: string;
  /** Process exit code. */
  readonly exit: ExitCode;
}

/**
 * Renders the help text for `atelier-platform` (`ap`).
 * @param commands Registered commands.
 * @returns Formatted help text ending in a newline.
 */
function help(commands: readonly Runnable[]): string {
  const lines = ['Usage: atelier-platform (ap) <command> [args] [flags]', '', 'Commands:'];
  for (const command of commands) {
    lines.push(`  ${command.usage.padEnd(44)} ${command.summary}`);
  }
  lines.push('', 'Flags:');
  for (const [name, spec] of Object.entries(FLAGS)) {
    lines.push(`  --${name.padEnd(10)} ${spec.help}`);
  }
  lines.push(
    '',
    `Events: ${EVENT_KINDS.join(', ')}`,
    'Exit codes: 0 ok, 1 error or refused, 2 usage, 3 blocked by a gate.',
  );
  return `${lines.join('\n')}\n`;
}

/**
 * Renders notices for human stderr output.
 * @param label Prefix (`refused` or `warning`).
 * @param notices Notices to render.
 * @returns One line per notice.
 */
function noticeLines(label: string, notices: readonly Notice[]): string {
  return notices.map((notice) => `${label}: ${notice.message} [${notice.code}]\n`).join('');
}

/**
 * Renders an envelope either as JSON or human text.
 * @param envelope Result envelope.
 * @param text Human stdout text.
 * @param json True when `--json` was given.
 * @param exit Process exit code.
 * @returns Rendered CLI result.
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
 * Runs the platform CLI against the provided context and commands.
 * @param argv Arguments after the program name.
 * @param ctx Execution context and ports.
 * @param commands Registered commands.
 * @returns Standard output, standard error, and exit code.
 */
export async function runCli(
  argv: readonly string[],
  ctx: Context,
  commands: readonly Runnable[],
): Promise<CliResult> {
  /** Finds a registered command by name. */
  const find = (name: string): Runnable | undefined => commands.find((c) => c.name === name);
  const line = readCommandLine(argv, (name): readonly FlagName[] | undefined => find(name)?.flags);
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
    const envelope: Envelope = {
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
 * Renders an uncaught error as exit code 1, inside the JSON envelope when `--json` is set.
 * @param argv Arguments after the program name.
 * @param error The thrown value.
 * @param command Command name when known.
 * @returns Rendered CLI result.
 */
export function internalFailure(
  argv: readonly string[],
  error: unknown,
  command: string | null = null,
): CliResult {
  const message = error instanceof Error ? error.message : String(error);
  const envelope: Envelope = {
    ok: false,
    command: command ?? argv.find((arg) => !arg.startsWith('-')) ?? null,
    data: null,
    refusals: [{ code: 'internal', message }],
    warnings: [],
  };
  return render(envelope, '', argv.includes('--json'), EXIT.error);
}
