// Reads the JSON a hook prints, typed with every field a host reads as optional.

/** A hook's stdout, as either host reads it. */
export interface HookOutput {
  /** Top-level decision: Antigravity's, or Claude Code's Stop decision. */
  readonly decision?: string;
  /** The reason that goes with the decision. */
  readonly reason?: string;
  /** Claude Code's message for the person. */
  readonly systemMessage?: string;
  /** Claude Code's event-specific output. */
  readonly hookSpecificOutput?: {
    /** The event. */
    readonly hookEventName?: string;
    /** Text added to the agent's context. */
    readonly additionalContext?: string;
    /** A PreToolUse decision. */
    readonly permissionDecision?: string;
    /** The reason for the PreToolUse decision. */
    readonly permissionDecisionReason?: string;
  };
  /** Antigravity's injected steps. */
  readonly injectSteps?: readonly {
    /** A system message step. */
    readonly systemMessage: {
      /** The message text. */
      readonly systemMessage: string;
    };
  }[];
}

/**
 * Parses a hook's stdout.
 * @param stdout The text the guard printed.
 * @returns The parsed output.
 */
export function hookOutput(stdout: string): HookOutput {
  return JSON.parse(stdout) as HookOutput;
}

/**
 * Parses hook input JSON as a mutable record, for tests that remove or replace a field.
 * @param stdin Hook input.
 * @returns The input object.
 */
export function inputRecord(stdin: string): Record<string, unknown> {
  return JSON.parse(stdin) as Record<string, unknown>;
}
