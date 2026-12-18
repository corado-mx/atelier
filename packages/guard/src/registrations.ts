// Builds each host's hook registrations from the rule table, so a rule's tools and events are
// registered in one place. The CLI (`atelier install`) reuses these builders for the committed
// `.claude/settings.json`, `.agents/hooks.json` and `.codex/hooks.json`; the build writes the
// default shapes to `packages/guard/registrations/`.

import { HOST_TOOLS, TOOL_KINDS, type EventName, type HostId, type ToolKind } from './host.ts';
import { RULES } from './rules/table.ts';
import type { Profile, Rule } from './rules/types.ts';

/**
 * The lowest Claude Code version the registrations rely on: `onFailure` needs 2.1.295, and a
 * `Bash` matcher reaches `Monitor` commands only from 2.1.314. `atelier doctor` enforces it.
 */
export const MIN_CLAUDE_CODE_VERSION = '2.1.314';

/** Seconds each event's hook may run before the host stops it. */
export const TIMEOUTS: Readonly<Record<EventName, number>> = {
  SessionStart: 10,
  PreToolUse: 30,
  PostToolUse: 60,
  Stop: 600,
};

/** Claude Code session sources that get the rule card: not `resume`, which already has it. */
const CLAUDE_SESSION_SOURCES = 'startup|clear|compact';

/** One Claude Code command hook, in exec form. */
export interface ClaudeHandler {
  /** Always `command`. */
  readonly type: 'command';
  /** The program, `node`. */
  readonly command: string;
  /** Arguments: the guard path and the host. */
  readonly args: readonly string[];
  /** Seconds before the host stops the hook. */
  readonly timeout: number;
  /** `block` on deny events, so a guard that cannot run blocks the call. */
  readonly onFailure?: 'block';
}

/** One Claude Code matcher group. */
export interface ClaudeGroup {
  /** Tool names or session sources, separated by `|`. */
  readonly matcher?: string;
  /** The handlers. */
  readonly hooks: readonly ClaudeHandler[];
}

/** Claude Code's `hooks` object, as in `.claude/settings.json` or a plugin's `hooks/hooks.json`. */
export interface ClaudeHooks {
  /** Matcher groups by event. */
  readonly hooks: Partial<Record<EventName, readonly ClaudeGroup[]>>;
}

/** One Antigravity command handler. */
export interface AntigravityHandler {
  /** Always `command`. */
  readonly type: 'command';
  /** The shell command. */
  readonly command: string;
  /** Seconds before the host stops the hook. */
  readonly timeout: number;
}

/** One Antigravity tool matcher group. */
export interface AntigravityToolGroup {
  /** A regular expression over tool names. */
  readonly matcher: string;
  /** The handlers. */
  readonly hooks: readonly AntigravityHandler[];
}

/** Antigravity's `hooks.json`: named hook definitions, each with events. */
export type AntigravityHooks = Readonly<
  Record<string, Partial<Record<EventName, readonly (AntigravityHandler | AntigravityToolGroup)[]>>>
>;

/**
 * Lists the rules a set of profiles installs.
 * @param profiles Installed profiles; `core` is always included.
 * @returns The rules.
 */
function rulesFor(profiles: readonly Profile[]): Rule[] {
  const wanted = new Set<Profile>(['core', ...profiles]);
  return RULES.filter((rule) => wanted.has(rule.profile));
}

/**
 * Lists the tool names an event's rules read, in the host's names.
 * @param host The host.
 * @param event `PreToolUse` or `PostToolUse`.
 * @param rules The installed rules.
 * @returns Tool names in map order, without repeats.
 */
export function toolNames(host: HostId, event: EventName, rules: readonly Rule[]): string[] {
  const kinds = new Set<ToolKind>();
  for (const rule of rules) {
    if (rule.event === 'PreToolUse' && event === 'PreToolUse')
      rule.tools.forEach((k) => kinds.add(k));
    if (rule.event === 'PostToolUse' && event === 'PostToolUse' && rule.hosts.includes(host)) {
      rule.tools.forEach((kind) => kinds.add(kind));
    }
  }
  return TOOL_KINDS.flatMap((kind) => (kinds.has(kind) ? HOST_TOOLS[host][kind] : []));
}

/**
 * Builds Claude Code's hook registrations.
 * @param guardPath The guard path as Claude Code should expand it, such as
 *   `${CLAUDE_PROJECT_DIR}/.atelier/guard.mjs` in settings or `${CLAUDE_PLUGIN_ROOT}/.atelier/guard.mjs`
 *   in a plugin.
 * @param profiles Installed profiles beyond `core`.
 * @returns The `hooks` object.
 */
export function claudeHooks(guardPath: string, profiles: readonly Profile[] = []): ClaudeHooks {
  const rules = rulesFor(profiles);
  /** Builds the handler for one event. */
  const handler = (event: EventName): ClaudeHandler => ({
    type: 'command',
    command: 'node',
    args: [guardPath, '--host', 'claude'],
    timeout: TIMEOUTS[event],
    ...(event === 'PreToolUse' ? { onFailure: 'block' as const } : {}),
  });
  const hooks: Partial<Record<EventName, readonly ClaudeGroup[]>> = {};
  if (rules.some((rule) => rule.event === 'SessionStart')) {
    hooks.SessionStart = [{ matcher: CLAUDE_SESSION_SOURCES, hooks: [handler('SessionStart')] }];
  }
  for (const event of ['PreToolUse', 'PostToolUse'] as const) {
    const names = toolNames('claude', event, rules);
    if (names.length > 0) hooks[event] = [{ matcher: names.join('|'), hooks: [handler(event)] }];
  }
  if (rules.some((rule) => rule.event === 'Stop')) hooks.Stop = [{ hooks: [handler('Stop')] }];
  return { hooks };
}

/**
 * Builds Antigravity's hook registrations. Antigravity has no fail-closed setting, so the guard
 * itself prints a deny when it fails.
 * @param guardPath The guard path relative to the folder the hook runs in, such as
 *   `.atelier/guard.mjs` for the workspace or `./.atelier/guard.mjs` for a plugin.
 * @param profiles Installed profiles beyond `core`.
 * @returns The `hooks.json` object.
 */
export function antigravityHooks(
  guardPath: string,
  profiles: readonly Profile[] = [],
): AntigravityHooks {
  const rules = rulesFor(profiles);
  /** Builds the handler for one event. */
  const handler = (event: EventName): AntigravityHandler => ({
    type: 'command',
    command: `node ${guardPath} --host antigravity`,
    timeout: TIMEOUTS[event],
  });
  const events: Partial<Record<EventName, readonly (AntigravityHandler | AntigravityToolGroup)[]>> =
    {};
  if (rules.some((rule) => rule.event === 'SessionStart'))
    events.SessionStart = [handler('SessionStart')];
  for (const event of ['PreToolUse', 'PostToolUse'] as const) {
    const names = toolNames('antigravity', event, rules);
    if (names.length > 0) events[event] = [{ matcher: names.join('|'), hooks: [handler(event)] }];
  }
  if (rules.some((rule) => rule.event === 'Stop')) events.Stop = [handler('Stop')];
  return { 'atelier-guard': events };
}

/** Codex session sources that get the rule card: not `resume`, which already has it. */
const CODEX_SESSION_SOURCES = 'startup|clear|compact|fork';

/**
 * The command every Codex hook runs. Codex gives project hooks no project folder variable and runs
 * them from the session folder, which may be a monorepo package, so the command asks git for the
 * repository root, after clearing `GIT_DIR` and `GIT_WORK_TREE`, which would point that lookup
 * elsewhere. When git cannot answer, `node` fails and `onFailure: block` stops the call.
 */
export const CODEX_GUARD_COMMAND =
  'unset GIT_DIR GIT_WORK_TREE; node "$(git rev-parse --show-toplevel)/.atelier/guard.mjs" --host codex';

/** One Codex command hook: Claude Code's shape, with the whole command line in `command`. */
export interface CodexHandler {
  /** Always `command`. */
  readonly type: 'command';
  /** The shell command line. */
  readonly command: string;
  /** Seconds before Codex stops the hook. */
  readonly timeout: number;
  /** `block` on deny events, so a guard that cannot run blocks the call. */
  readonly onFailure?: 'block';
}

/** One Codex matcher group. */
export interface CodexGroup {
  /** Tool names or session sources, separated by `|`. */
  readonly matcher?: string;
  /** The handlers. */
  readonly hooks: readonly CodexHandler[];
}

/** Codex's `.codex/hooks.json`. */
export interface CodexHooks {
  /** Matcher groups by event. */
  readonly hooks: Partial<Record<EventName, readonly CodexGroup[]>>;
}

/**
 * Builds Codex's hook registrations for `.codex/hooks.json`. Codex reads the same hooks from every
 * `.codex/` between the session folder and the git root, so one file at the root serves every
 * monorepo package. Codex runs a project hook only after someone trusts it in `/hooks`.
 * @param profiles Installed profiles beyond `core`.
 * @returns The `hooks.json` object.
 */
export function codexHooks(profiles: readonly Profile[] = []): CodexHooks {
  const rules = rulesFor(profiles);
  /** Builds the handler for one event. */
  const handler = (event: EventName): CodexHandler => ({
    type: 'command',
    command: CODEX_GUARD_COMMAND,
    timeout: TIMEOUTS[event],
    ...(event === 'PreToolUse' ? { onFailure: 'block' as const } : {}),
  });
  const hooks: Partial<Record<EventName, readonly CodexGroup[]>> = {};
  if (rules.some((rule) => rule.event === 'SessionStart')) {
    hooks.SessionStart = [{ matcher: CODEX_SESSION_SOURCES, hooks: [handler('SessionStart')] }];
  }
  for (const event of ['PreToolUse', 'PostToolUse'] as const) {
    const names = toolNames('codex', event, rules);
    if (names.length > 0) hooks[event] = [{ matcher: names.join('|'), hooks: [handler(event)] }];
  }
  if (rules.some((rule) => rule.event === 'Stop')) hooks.Stop = [{ hooks: [handler('Stop')] }];
  return { hooks };
}

/** The registration files the build writes, by file name. */
export const REGISTRATION_FILES: Readonly<Record<string, () => unknown>> = {
  'claude-settings.json': () => claudeHooks('${CLAUDE_PROJECT_DIR}/.atelier/guard.mjs'),
  'claude-plugin.hooks.json': () => claudeHooks('${CLAUDE_PLUGIN_ROOT}/.atelier/guard.mjs'),
  'antigravity-workspace.hooks.json': () => antigravityHooks('.atelier/guard.mjs'),
  'antigravity-plugin.hooks.json': () => antigravityHooks('./.atelier/guard.mjs'),
  'codex-hooks.json': () => codexHooks(),
};
