// Runs one command line: picks the command, runs its stages and renders the result. Every
// failure ends in the envelope and a fixed exit code; nothing escapes as a stack trace.

import { FLAGS, readCommandLine, type FlagName } from './args.ts';
import { EXIT, type Context, type Envelope, type ExitCode, type Runnable } from './command.ts';
import type { Notice } from './notice.ts';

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
  const lines = ['Usage: atelier <command> [flags]', '', 'Commands:'];
  for (const command of commands) lines.push(`  ${command.name.padEnd(10)} ${command.summary}`);
  lines.push('', 'Flags:');
  for (const [name, spec] of Object.entries(FLAGS)) {
    lines.push(`  --${name.padEnd(9)} ${spec.help}`);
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
  return notices.map((notice) => `${label}: ${notice.message} [${notice.code}]\n`).join('');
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
  const json = argv.includes('--json');
  /** Finds a command by name. */
  const find = (name: string): Runnable | undefined => commands.find((c) => c.name === name);
  const line = readCommandLine(argv, (name): readonly FlagName[] | undefined => find(name)?.flags);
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
    const message = error instanceof Error ? error.message : String(error);
    const envelope = {
      ok: false,
      command: command.name,
      data: null,
      refusals: [{ code: 'internal', message }],
      warnings: [],
    };
    return render(envelope, '', json, EXIT.internal);
  }
}
