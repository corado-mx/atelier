// Runs one hook call: reads the host's input, runs the rule table, renders the host's output.
// Any failure on a tool call denies it: see renderFailure in host.ts.

import { decide } from './engine.ts';
import { claudeFormat, HOST_IDS, isRecord, readEvent, render, renderFailure } from './host.ts';
import type { EventName, HostId, Rendered } from './host.ts';
import { withDeadline, type Ports } from './ports.ts';
import { createRepo } from './repo.ts';
import { RULES } from './rules/table.ts';
import type { Rule } from './rules/types.ts';

/**
 * Time every program one hook call runs may take together, in milliseconds, below each event's
 * registered timeout. The stop gate keeps its own budget.
 */
const BUDGETS_MS: Readonly<Partial<Record<EventName, number>>> = {
  SessionStart: 8_000,
  PreToolUse: 25_000,
  PostToolUse: 50_000,
};

/**
 * Reads the host from the arguments.
 * @param argv Arguments after the script.
 * @returns The host, or undefined when it is missing or unknown.
 */
export function hostArgument(argv: readonly string[]): HostId | undefined {
  const at = argv.indexOf('--host');
  const value = at === -1 ? undefined : argv[at + 1];
  return HOST_IDS.find((host) => host === value);
}

/**
 * Reads the event name from raw input, for failures before the input is fully read.
 * @param host The host.
 * @param data Parsed input.
 * @returns The event name, when present.
 */
function eventName(host: HostId, data: unknown): EventName | undefined {
  if (!isRecord(data)) return undefined;
  const value = data[claudeFormat(host) ? 'hook_event_name' : 'hookEventName'];
  const names: readonly EventName[] = ['SessionStart', 'PreToolUse', 'PostToolUse', 'Stop'];
  return names.find((name) => name === value);
}

/**
 * Runs one hook call. Never throws: a failure on a tool call, or before the event is known,
 * denies; a failure on another event lets the session go on.
 * @param argv Arguments after the script.
 * @param stdin The hook input.
 * @param ports The machine.
 * @param rules The rule table.
 * @returns What to print and the exit code.
 */
export function runGuard(
  argv: readonly string[],
  stdin: string,
  ports: Ports,
  rules: readonly Rule[] = RULES,
): Rendered {
  const host = hostArgument(argv);
  if (host === undefined)
    return renderFailure(undefined, 'run it with --host claude or --host antigravity');
  let event: EventName | undefined;
  try {
    const data: unknown = JSON.parse(stdin);
    event = eventName(host, data);
    const parsed = readEvent(host, data);
    const budget = BUDGETS_MS[parsed.event];
    const limited = budget === undefined ? ports : withDeadline(ports, budget);
    const ctx = { host, cwd: parsed.cwd, ports: limited, repo: createRepo(parsed.cwd, limited) };
    return render(host, parsed.event, decide(parsed, ctx, rules));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (event === undefined || event === 'PreToolUse') return renderFailure(host, message);
    return render(host, event, { type: 'notice', text: `atelier guard could not run: ${message}` });
  }
}
