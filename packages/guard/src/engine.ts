// Runs the rule table for one hook call. Deny rules fail closed: a rule that throws denies.

import { isRecord, type GuardEvent, type Outcome } from './host.ts';
import { ShellSyntaxError } from './shell/parse.ts';
import { invocations, type Invocation } from './shell/unwrap.ts';
import { PROFILES, type Call, type Context, type Profile, type Rule } from './rules/types.ts';

/** Report text kept in one stop or tool report. */
const REPORT_LIMIT = 6_000;

/**
 * Reads which profiles are installed: `core`, plus the profile `atelier.lock.json` names.
 * @param ctx What rules can read.
 * @returns The profiles.
 */
function installedProfiles(ctx: Context): ReadonlySet<Profile> {
  const profiles = new Set<Profile>(['core']);
  let lock: unknown;
  try {
    lock = ctx.repo.readRootJson('atelier.lock.json');
  } catch {
    // git could not run: only the rules that need git fail closed, inside their own checks.
    return profiles;
  }
  const named = isRecord(lock) ? lock['profile'] : undefined;
  const known = PROFILES.find((profile) => profile === named);
  if (known !== undefined) profiles.add(known);
  return profiles;
}

/**
 * Formats a rule's error as a fail-closed reason.
 * @param id The rule.
 * @param error What it threw.
 * @returns The reason.
 */
function failedClosed(id: string, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return `[${id}] could not check this call, so it is denied: ${message}`;
}

/**
 * Joins report lines and trims them to the report limit.
 * @param lines Lines.
 * @returns The text.
 */
function joinReport(lines: readonly string[]): string {
  const text = lines.join('\n\n');
  return text.length <= REPORT_LIMIT ? text : `${text.slice(0, REPORT_LIMIT)}\n...`;
}

/**
 * Decides one hook call.
 * @param event The call.
 * @param ctx What rules can read.
 * @param rules The rule table.
 * @returns The decision.
 */
export function decide(event: GuardEvent, ctx: Context, rules: readonly Rule[]): Outcome {
  const profiles = installedProfiles(ctx);
  const active = rules.filter((rule) => profiles.has(rule.profile));
  switch (event.event) {
    case 'SessionStart': {
      const texts = active.flatMap((rule) => {
        if (rule.event !== 'SessionStart') return [];
        const text = rule.context(ctx);
        return text === undefined ? [] : [text];
      });
      return texts.length === 0 ? { type: 'pass' } : { type: 'context', text: texts.join('\n\n') };
    }
    case 'PreToolUse':
      return decideTool(event.tool, ctx, active);
    case 'PostToolUse': {
      const tool = event.tool;
      if (tool === undefined) return { type: 'pass' };
      const call: Call = { tool, programs: [] };
      const lines = active.flatMap((rule) => {
        if (rule.event !== 'PostToolUse' || !rule.tools.includes(tool.kind)) return [];
        if (!rule.hosts.includes(ctx.host)) return [];
        try {
          return rule.report(call, ctx).map((line) => `[${rule.id}] ${line}`);
        } catch (error) {
          return [
            `[${rule.id}] could not run: ${error instanceof Error ? error.message : String(error)}`,
          ];
        }
      });
      return lines.length === 0 ? { type: 'pass' } : { type: 'context', text: joinReport(lines) };
    }
    case 'Stop': {
      if (event.skip) return { type: 'pass' };
      if (event.repeat) return { type: 'pass' };
      const block: string[] = [];
      const report: string[] = [];
      for (const rule of active) {
        if (rule.event !== 'Stop') continue;
        try {
          const found = rule.check(ctx);
          block.push(...found.block.map((line) => `[${rule.id}] ${line}`));
          report.push(...found.report.map((line) => `[${rule.id}] ${line}`));
        } catch (error) {
          report.push(
            `[${rule.id}] could not run: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
      if (block.length > 0) {
        const reason = `Local gates fail in the packages you changed. Fix them before you stop:\n\n${joinReport([...block, ...report])}`;
        return { type: 'block-stop', reason };
      }
      return report.length > 0 ? { type: 'notice', text: joinReport(report) } : { type: 'pass' };
    }
  }
}

/**
 * Decides a tool call before it runs.
 * @param tool The call, or undefined for a tool the guard does not watch.
 * @param ctx What rules can read.
 * @param active Rules for the installed profiles.
 * @returns A deny with every reason, or a pass.
 */
function decideTool(
  tool: Call['tool'] | undefined,
  ctx: Context,
  active: readonly Rule[],
): Outcome {
  if (tool === undefined) return { type: 'pass' };
  let programs: Invocation[] = [];
  if (tool.kind === 'shell') {
    try {
      programs = invocations(tool.command ?? '');
    } catch (error) {
      const message = error instanceof ShellSyntaxError ? error.message : String(error);
      // PowerShell syntax the POSIX reader cannot split is only refused when it may run git or gh.
      if (tool.name === 'PowerShell' && !/\b(?:git|gh)\b/i.test(tool.command ?? '')) {
        return { type: 'pass' };
      }
      return {
        type: 'deny',
        reason: `atelier guard denied this call:\n- [unreadable-command] The command could not be read (${message}). Write it more plainly.`,
      };
    }
  }
  const call: Call = { tool, programs };
  const reasons: string[] = [];
  for (const rule of active) {
    if (rule.event !== 'PreToolUse' || !rule.tools.includes(tool.kind)) continue;
    try {
      reasons.push(...rule.check(call, ctx).map((reason) => `[${rule.id}] ${reason}`));
    } catch (error) {
      reasons.push(failedClosed(rule.id, error));
    }
  }
  if (reasons.length === 0) return { type: 'pass' };
  return {
    type: 'deny',
    reason: `atelier guard denied this call:\n- ${[...new Set(reasons)].join('\n- ')}`,
  };
}
