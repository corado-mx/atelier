// The shape of a rule. Each rule belongs to a profile, so profile rules (platform, app-python)
// slot into the same table and only run where that profile is installed.

import type { HostId, ToolCall, ToolKind } from '../host.ts';
import type { Ports } from '../ports.ts';
import type { Repo } from '../repo.ts';
import type { Invocation } from '../shell/unwrap.ts';

/** Install profiles. `core` rules run in every repository. */
export const PROFILES = ['core', 'platform', 'app-ts', 'app-python'] as const;

/** One install profile. */
export type Profile = (typeof PROFILES)[number];

/** What a rule can read about the call it judges. */
export interface Context {
  /** The host that ran the guard. */
  readonly host: HostId;
  /** The session folder. */
  readonly cwd: string;
  /** The machine. */
  readonly ports: Ports;
  /** Repository facts, read on first use. */
  readonly repo: Repo;
}

/** A tool call, with the programs its command line runs. */
export interface Call {
  /** The tool call. */
  readonly tool: ToolCall;
  /** The programs a shell call runs, wrappers peeled off; empty for other tools. */
  readonly programs: readonly Invocation[];
}

/** Fields every rule has. */
interface RuleBase {
  /** Stable id, used in deny reasons and the corpus. */
  readonly id: string;
  /** One line on what the rule does. */
  readonly title: string;
  /** The profile the rule ships with. */
  readonly profile: Profile;
}

/** A rule that may deny a tool call before it runs. Deny rules fail closed. */
export interface DenyRule extends RuleBase {
  /** The event. */
  readonly event: 'PreToolUse';
  /** Tool kinds the rule reads. */
  readonly tools: readonly ToolKind[];
  /**
   * Judges a call.
   * @param call The call.
   * @param ctx What the rule can read.
   * @returns One reason per problem; empty to allow.
   */
  check(call: Call, ctx: Context): string[];
}

/** A rule that reports on a tool call after it ran. Never blocks. */
export interface ReportRule extends RuleBase {
  /** The event. */
  readonly event: 'PostToolUse';
  /** Tool kinds the rule reads. */
  readonly tools: readonly ToolKind[];
  /** Hosts that can show a report after a tool call. */
  readonly hosts: readonly HostId[];
  /**
   * Reports on a call.
   * @param call The call.
   * @param ctx What the rule can read.
   * @returns Report lines; empty when all is well.
   */
  report(call: Call, ctx: Context): string[];
}

/** What a stop gate found. */
interface StopFindings {
  /** Failures that keep the agent working, once. */
  readonly block: readonly string[];
  /** Failures to report only, such as ones already on the base branch. */
  readonly report: readonly string[];
}

/** A rule that runs when the agent stops. */
export interface StopRule extends RuleBase {
  /** The event. */
  readonly event: 'Stop';
  /**
   * Runs the gate.
   * @param ctx What the rule can read.
   * @returns What failed.
   */
  check(ctx: Context): StopFindings;
}

/** A rule that adds context when a session starts. */
export interface SessionRule extends RuleBase {
  /** The event. */
  readonly event: 'SessionStart';
  /**
   * Builds the text to add.
   * @param ctx What the rule can read.
   * @returns The text, or undefined for none.
   */
  context(ctx: Context): string | undefined;
}

/** Any rule. */
export type Rule = DenyRule | ReportRule | StopRule | SessionRule;
