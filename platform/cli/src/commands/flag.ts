// `atelier-platform flag set <name> on|off --env <env>`: flips a feature flag through the app's
// console command (`AppConsole`), records an audit line built strictly from validated fields,
// updates stored flag state, and writes `flag.changed` to `platform/events/<env>.jsonl`.

import type { Command, Outcome } from '../cli/command.ts';
import type { Notice } from '../cli/notice.ts';
import {
  EVENT_SCHEMA_VERSION,
  isFlagState,
  isValidEnvName,
  isValidFlagName,
  type Deployment,
  type Flag,
  type FlagState,
  type PlatformEvent,
} from '../domain.ts';
import { formatDeployment, formatEvent, formatFlag } from '../format.ts';

/** Parsed arguments for `flag set`. */
interface FlagSetInput {
  /** Flag name. */
  readonly name: string;
  /** Target flag state (`on` or `off`). */
  readonly state: FlagState;
  /** Target environment name. */
  readonly env: string;
}

/** Domain objects returned by `flag set`. */
interface FlagSetData {
  /** True when `--dry-run` prevented changes. */
  readonly dryRun: boolean;
  /** The updated (or planned) flag. */
  readonly flag: Flag;
  /** The active deployment the flag was toggled on. */
  readonly deployment: Deployment;
  /** The emitted `flag.changed` event, or null on dry run. */
  readonly event: PlatformEvent | null;
}

/**
 * Replaces or inserts a flag entry in a sorted flag list.
 * @param flags Existing flags.
 * @param updated Updated flag.
 * @returns New sorted flag array.
 */
function upsertFlag(flags: readonly Flag[], updated: Flag): readonly Flag[] {
  const byName = new Map<string, Flag>();
  for (const flag of flags) byName.set(flag.name, flag);
  byName.set(updated.name, updated);
  return [...byName.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** The `flag` command (`flag set <name> on|off --env <env>`). */
export const flag: Command<FlagSetInput, FlagSetData> = {
  name: 'flag',
  usage: 'flag set <name> on|off --env <env>',
  summary: 'flip a feature flag via the app console, record an audit line, and emit flag.changed',
  flags: ['env'],
  parse(line) {
    const refusals: Notice[] = [];
    const [action, name, rawState, ...extra] = line.positionals;
    if (action !== 'set') {
      refusals.push({
        code: 'usage',
        message: 'usage: flag set <name> on|off --env <env>',
      });
    } else {
      if (name === undefined) {
        refusals.push({ code: 'usage', message: 'flag name is required' });
      } else if (!isValidFlagName(name)) {
        refusals.push({
          code: 'usage',
          message: `flag name "${name}" must match /^[a-z][a-z0-9._-]*$/`,
        });
      }
      if (rawState === undefined || !isFlagState(rawState)) {
        refusals.push({ code: 'usage', message: 'flag state must be "on" or "off"' });
      }
      for (const unexpected of extra) {
        refusals.push({ code: 'usage', message: `unexpected argument "${unexpected}"` });
      }
    }
    const [env] = line.values.get('env') ?? [];
    if (env === undefined) {
      refusals.push({ code: 'usage', message: '--env is required' });
    } else if (!isValidEnvName(env)) {
      refusals.push({ code: 'usage', message: `--env "${env}" must match /^[a-z][a-z0-9-]*$/` });
    }
    if (
      refusals.length > 0 ||
      name === undefined ||
      rawState === undefined ||
      !isFlagState(rawState) ||
      env === undefined
    ) {
      return { input: null, refusals };
    }
    return { input: { name, state: rawState, env }, refusals: [] };
  },
  async preflight(input, ctx) {
    const refusals: Notice[] = [];
    const [record, service] = await Promise.all([
      ctx.ports.state.loadEnv(input.env),
      ctx.ports.runtime.inspectService(input.env),
    ]);
    if (record?.active === undefined || record.active === null) {
      refusals.push({
        code: 'no-active-deployment',
        message: `environment "${input.env}" has no active deployment`,
      });
      return refusals;
    }
    if (service === undefined || !service.running) {
      refusals.push({
        code: 'service-not-running',
        message: `service for environment "${input.env}" is not running`,
      });
    }
    return refusals;
  },
  async run(input, ctx, dryRun): Promise<Outcome<FlagSetData>> {
    if (dryRun) {
      const [record, service] = await Promise.all([
        ctx.ports.state.loadEnv(input.env),
        ctx.ports.runtime.inspectService(input.env),
      ]);
      if (record?.active === undefined || record.active === null || service === undefined) {
        throw new Error(`active deployment disappeared after preflight for "${input.env}"`);
      }
      const active = record.active;
      const warnings: Notice[] = [];
      if (active.release.flags.length > 0 && !active.release.flags.includes(input.name)) {
        warnings.push({
          code: 'undeclared-flag',
          message: `flag "${input.name}" is not listed in release ${active.release.app}@${active.release.version}`,
        });
      }
      const plannedFlag: Flag = {
        name: input.name,
        state: input.state,
        env: input.env,
        updatedAt: ctx.ports.clock.now(),
      };
      return {
        ok: true,
        data: { dryRun: true, flag: plannedFlag, deployment: active, event: null },
        refusals: [],
        warnings,
      };
    }

    return ctx.ports.state.withEnvLock(input.env, async () => {
      const [record, service] = await Promise.all([
        ctx.ports.state.loadEnv(input.env),
        ctx.ports.runtime.inspectService(input.env),
      ]);
      if (record?.active === undefined || record.active === null || service === undefined) {
        throw new Error(`active deployment disappeared after preflight for "${input.env}"`);
      }
      const active = record.active;
      const warnings: Notice[] = [];
      if (active.release.flags.length > 0 && !active.release.flags.includes(input.name)) {
        warnings.push({
          code: 'undeclared-flag',
          message: `flag "${input.name}" is not listed in release ${active.release.app}@${active.release.version}`,
        });
      }

      const consoleResult = await ctx.ports.appConsole.setFlag(
        { containerId: service.containerId, app: active.release.app, env: input.env },
        input.name,
        input.state,
      );
      const updatedAt = ctx.ports.clock.now();
      const updatedFlag: Flag = {
        name: consoleResult.name,
        state: consoleResult.state,
        env: input.env,
        updatedAt,
        audit: consoleResult.audit,
      };

      await ctx.ports.state.appendAudit(input.env, consoleResult.audit);
      await ctx.ports.state.saveEnv({
        ...record,
        flags: upsertFlag(record.flags, updatedFlag),
      });

      const event: PlatformEvent = {
        v: EVENT_SCHEMA_VERSION,
        id: ctx.ports.clock.nextId('evt'),
        kind: 'flag.changed',
        time: updatedAt,
        env: input.env,
        digest: active.release.digest,
        requirements: active.release.requirements,
        payload: {
          app: active.release.app,
          flag: updatedFlag.name,
          state: updatedFlag.state,
          audit: consoleResult.audit,
        },
      };
      await ctx.ports.events.append(event);

      return {
        ok: true,
        data: { dryRun: false, flag: updatedFlag, deployment: active, event },
        refusals: [],
        warnings,
      };
    });
  },
  print({ data }) {
    const lines: string[] = [formatFlag(data.flag), formatDeployment(data.deployment)];
    if (data.event !== null) lines.push(formatEvent(data.event));
    if (data.dryRun) lines.push('Dry run: console command was not executed and no event written.');
    return `${lines.join('\n')}\n`;
  },
};
