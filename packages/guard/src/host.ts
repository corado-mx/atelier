// Everything that differs between hosts: tool names, the input each host sends on stdin, and the
// output each host reads back. Codex speaks Claude Code's hook format, with its own tool names.
// Rules never see a host's own format.

import { isAbsolute, resolve } from 'node:path';

/** The hosts the guard serves. */
export const HOST_IDS = ['claude', 'antigravity', 'codex'] as const;

/** One host. */
export type HostId = (typeof HOST_IDS)[number];

/** Kinds of tool a rule can watch. */
export const TOOL_KINDS = ['shell', 'read', 'search', 'edit', 'write'] as const;

/** One kind of tool. */
export type ToolKind = (typeof TOOL_KINDS)[number];

/**
 * Tool names per host and kind: the only place host tool names live. A unit test checks every
 * name against each host's documented tool list. Claude Code sends `Monitor` commands to a `Bash`
 * matcher as Bash calls, so `Monitor` stays out of the map.
 */
export const HOST_TOOLS: Readonly<Record<HostId, Readonly<Record<ToolKind, readonly string[]>>>> = {
  claude: {
    shell: ['Bash', 'PowerShell'],
    read: ['Read'],
    search: ['Grep'],
    edit: ['Edit', 'MultiEdit', 'NotebookEdit'],
    write: ['Write'],
  },
  antigravity: {
    shell: ['run_command'],
    read: ['read_file'],
    search: [],
    edit: ['edit_file'],
    write: ['write_file'],
  },
  // Codex reads files through the shell, and every edit or new file is one `apply_patch` call.
  codex: {
    shell: ['Bash'],
    read: [],
    search: [],
    edit: ['apply_patch'],
    write: [],
  },
};

/**
 * Tells whether a host sends and reads Claude Code's hook format.
 * @param host The host.
 * @returns True for Claude Code and Codex.
 */
export function claudeFormat(host: HostId): boolean {
  return host !== 'antigravity';
}

/** A patch header that names a file, matched on a trimmed line. */
const PATCH_HEADER = /^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/;

/**
 * Lists the files an `apply_patch` patch adds, changes, deletes or moves to. Codex trims each line
 * before it reads a header (codex-rs/apply-patch/src/streaming_parser.rs at 2d42293), so this does
 * too: an indented header names a file just as a plain one does.
 * @param patch The patch text.
 * @returns The paths as the patch writes them.
 */
export function patchPaths(patch: string): string[] {
  return patch
    .split(/\r?\n/)
    .map((line) => PATCH_HEADER.exec(line.trim())?.[1]?.trim() ?? '')
    .filter((path) => path !== '');
}

/** One hook event the guard handles. */
export type EventName = 'SessionStart' | 'PreToolUse' | 'PostToolUse' | 'Stop';

/** A tool call, the same for both hosts. */
export interface ToolCall {
  /** What kind of tool it is. */
  readonly kind: ToolKind;
  /** The host's tool name. */
  readonly name: string;
  /** The command line, for shell tools. */
  readonly command: string | undefined;
  /** Absolute paths the tool reads or writes. */
  readonly paths: readonly string[];
  /** The search tool's file glob, if any. */
  readonly glob: string | undefined;
}

/** A hook call, the same for both hosts. */
export type GuardEvent =
  | { readonly event: 'SessionStart'; readonly cwd: string }
  | {
      readonly event: 'PreToolUse' | 'PostToolUse';
      readonly cwd: string;
      /** The call, or undefined when its tool is not one the guard knows. */
      readonly tool: ToolCall | undefined;
    }
  | {
      readonly event: 'Stop';
      readonly cwd: string;
      /** True when the host is already continuing because of an earlier stop hook. */
      readonly repeat: boolean;
      /** True when the session stopped for a reason the gate leaves alone, such as a cancel. */
      readonly skip: boolean;
    };

/** Thrown when the host's input is not what the guard expects. */
class InputError extends Error {
  /** The error's name, for messages. */
  override readonly name = 'InputError';
}

/** Antigravity stop reasons the gate leaves alone: the person or the system ended the turn. */
const SKIPPED_STOPS = new Set([
  'USER_CANCELED',
  'ERROR',
  'MAX_INVOCATIONS',
  'MAX_FORCED_INVOCATIONS',
  'MAX_TOKEN_BUDGET_EXCEEDED',
]);

/**
 * Tells whether a value is a plain object.
 * @param value Any value.
 * @returns True for a non-null, non-array object.
 */
export function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Reads a string field.
 * @param record The object.
 * @param key The field.
 * @returns The string, or undefined when absent or not a string.
 */
function text(record: Readonly<Record<string, unknown>>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' ? value : undefined;
}

/**
 * Finds the kind of a host tool.
 * @param host The host.
 * @param name The tool name.
 * @returns The kind, or undefined for a tool the guard does not watch.
 */
function toolKind(host: HostId, name: string): ToolKind | undefined {
  return TOOL_KINDS.find((kind) => HOST_TOOLS[host][kind].includes(name));
}

/**
 * Reads a hook call from the host's input.
 * @param host The host that ran the guard.
 * @param data The parsed stdin JSON.
 * @returns The call.
 * @throws {InputError} When a field the guard needs is missing or has the wrong type.
 */
export function readEvent(host: HostId, data: unknown): GuardEvent {
  if (!isRecord(data)) throw new InputError('the hook input is not a JSON object');
  const event = text(data, claudeFormat(host) ? 'hook_event_name' : 'hookEventName');
  const cwd = text(data, 'cwd');
  if (cwd === undefined || cwd === '' || !isAbsolute(cwd)) {
    throw new InputError('the hook input has no absolute cwd');
  }
  switch (event) {
    case 'SessionStart':
      return { event, cwd };
    case 'PreToolUse':
    case 'PostToolUse':
      return { event, cwd, tool: readTool(host, data, cwd) };
    case 'Stop':
      if (claudeFormat(host))
        return { event, cwd, repeat: data['stop_hook_active'] === true, skip: false };
      return {
        event,
        cwd,
        repeat: data['continuationActive'] === true,
        skip: SKIPPED_STOPS.has(text(data, 'terminationReason') ?? ''),
      };
    default:
      throw new InputError(`the hook event ${JSON.stringify(event)} is not one the guard handles`);
  }
}

/**
 * Reads the tool call of a tool event.
 * @param host The host.
 * @param data The hook input.
 * @param cwd The session folder, for relative paths.
 * @returns The call, or undefined for a tool the guard does not watch.
 * @throws {InputError} When the tool name or a field the guard needs is missing.
 */
function readTool(
  host: HostId,
  data: Readonly<Record<string, unknown>>,
  cwd: string,
): ToolCall | undefined {
  const claude = claudeFormat(host);
  const call = claude ? data : data['toolCall'];
  if (!isRecord(call)) throw new InputError('the hook input has no tool call');
  const name = text(call, claude ? 'tool_name' : 'name');
  if (name === undefined || name === '') throw new InputError('the hook input names no tool');
  const input = call[claude ? 'tool_input' : 'args'];
  if (!isRecord(input)) throw new InputError(`the ${name} call has no input object`);
  const kind = toolKind(host, name);
  if (kind === undefined) return undefined;
  /** Reads a string field of the tool input. */
  const field = (key: string): string | undefined => text(input, key);
  /** Resolves a path against the session folder. */
  const absolute = (path: string): string => (isAbsolute(path) ? path : resolve(cwd, path));
  if (kind === 'shell') {
    const command = field(claude ? 'command' : 'CommandLine');
    if (command === undefined) throw new InputError(`the ${name} call has no command`);
    return { kind, name, command, paths: [], glob: undefined };
  }
  if (host === 'codex') {
    // `apply_patch` sends the whole patch as its command; the files are in its headers.
    const patch = field('command');
    if (patch === undefined) throw new InputError(`the ${name} call has no patch`);
    const paths = patchPaths(patch);
    if (paths.length === 0) throw new InputError(`the ${name} patch names no file`);
    return { kind, name, command: undefined, paths: paths.map(absolute), glob: undefined };
  }
  const pathKeys = claude ? ['file_path', 'notebook_path', 'path'] : ['Path'];
  const path = pathKeys.map(field).find((value) => value !== undefined);
  if (path === undefined && kind !== 'search') {
    throw new InputError(`the ${name} call names no file`);
  }
  return {
    kind,
    name,
    command: undefined,
    paths: path === undefined ? [] : [absolute(path)],
    glob: field('glob'),
  };
}

/** What the guard decided, before it is put in a host's format. */
export type Outcome =
  | { readonly type: 'pass' }
  | { readonly type: 'deny'; readonly reason: string }
  | { readonly type: 'context'; readonly text: string }
  | { readonly type: 'block-stop'; readonly reason: string }
  | { readonly type: 'notice'; readonly text: string };

/** What the guard process prints and how it exits. */
export interface Rendered {
  /** Standard output. */
  readonly stdout: string;
  /** Standard error. */
  readonly stderr: string;
  /** Exit code. */
  readonly exitCode: number;
}

/**
 * Puts a decision in the host's output format.
 * @param host The host.
 * @param event The event the decision answers.
 * @param outcome The decision.
 * @returns What to print and the exit code.
 */
export function render(host: HostId, event: EventName, outcome: Outcome): Rendered {
  /** Prints one JSON object and exits 0. */
  const json = (value: unknown): Rendered => ({
    stdout: `${JSON.stringify(value)}\n`,
    stderr: '',
    exitCode: 0,
  });
  if (host === 'antigravity') {
    switch (outcome.type) {
      case 'deny':
        return json({ decision: 'deny', reason: outcome.reason });
      case 'block-stop':
        return json({ decision: 'continue', reason: outcome.reason });
      case 'context':
        return event === 'SessionStart'
          ? json({ injectSteps: [{ systemMessage: { systemMessage: outcome.text } }] })
          : json({});
      case 'notice':
        if (event !== 'Stop') return json({});
        return { ...json({ decision: 'stop', reason: outcome.text }), stderr: `${outcome.text}\n` };
      default:
        if (event === 'PreToolUse') return json({ decision: 'allow' });
        if (event === 'Stop') return json({ decision: 'stop' });
        return json({});
    }
  }
  switch (outcome.type) {
    case 'deny':
      return json({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: outcome.reason,
        },
      });
    case 'block-stop':
      return json({ decision: 'block', reason: outcome.reason });
    case 'context':
      return json({
        hookSpecificOutput: { hookEventName: event, additionalContext: outcome.text },
      });
    case 'notice':
      return json({ systemMessage: outcome.text });
    default:
      return { stdout: '', stderr: '', exitCode: 0 };
  }
}

/**
 * The output for a guard that failed before it could decide. It denies: Claude Code and Codex
 * block on exit code 2, and Antigravity, which ignores a non-zero exit, gets a deny decision with
 * exit 0.
 * @param host The host, when known.
 * @param reason What went wrong.
 * @returns What to print and the exit code.
 */
export function renderFailure(host: HostId | undefined, reason: string): Rendered {
  const message = `atelier guard failed closed: ${reason}`;
  if (host !== undefined && claudeFormat(host)) {
    return { stdout: '', stderr: `${message}\n`, exitCode: 2 };
  }
  return {
    stdout: `${JSON.stringify({ decision: 'deny', reason: message })}\n`,
    stderr: `${message}\n`,
    exitCode: 0,
  };
}
