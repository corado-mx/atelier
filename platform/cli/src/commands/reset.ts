// `atelier-platform reset --env candidate`: drops and recreates the candidate PostgreSQL database
// at the Postgres level (never calls any app wipe command), reruns the active release's migration
// container (refusing when no migration command is declared), re-applies all recorded feature flags
// through `AppConsole`, waits for `/up` and `/ready`, and emits `deploy.succeeded` with
// `payload.reset: true`. Refused for any env other than `candidate`.

import type { Command, Context, Outcome } from '../cli/command.ts';
import type { Notice } from '../cli/notice.ts';
import {
  EVENT_SCHEMA_VERSION,
  isValidEnvName,
  type Deployment,
  type EndpointCheck,
  type Environment,
  type Flag,
  type PlatformEvent,
  type Release,
} from '../domain.ts';
import { formatDeployment, formatEnvironment, formatEvent, formatFlag } from '../format.ts';
import { waitForReady } from '../operations/probe-wait.ts';
import type { DatabaseHandle, EnvironmentRecord } from '../ports.ts';

/** Only environment where `reset` is permitted. */
const ALLOWED_RESET_ENV = 'candidate';

/** Parsed arguments for `reset`. */
interface ResetInput {
  /** Target environment name. */
  readonly env: string;
}

/** Domain objects returned by `reset`. */
interface ResetData {
  /** True when `--dry-run` prevented changes. */
  readonly dryRun: boolean;
  /** Active deployment that was reset. */
  readonly deployment: Deployment;
  /** Flags re-applied after the database reset. */
  readonly flags: readonly Flag[];
  /** Resulting environment state. */
  readonly environment: Environment;
  /** Emitted `deploy.succeeded` event with `payload.reset: true`, or null on dry run. */
  readonly event: PlatformEvent | null;
}

/**
 * Verifies every secret declared by `release.secrets` is available before wiping the candidate DB.
 * @param release Active release.
 * @param env Environment name.
 * @param ctx Command context.
 * @returns Refusals, empty when secrets are available.
 */
async function verifyResetSecrets(
  release: Release,
  env: string,
  ctx: Context,
): Promise<readonly Notice[]> {
  if (release.secrets.length === 0) return [];
  try {
    const bundle = await ctx.ports.secrets.resolve(release.secrets, env);
    if (bundle.missing.length > 0) {
      return bundle.missing.map((name) => ({
        code: 'secret-missing',
        message: `required secret "${name}" is missing`,
      }));
    }
    return [];
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return [{ code: 'secrets-unavailable', message }];
  }
}

/** The `reset` command (`reset --env candidate`). */
export const reset: Command<ResetInput, ResetData> = {
  name: 'reset',
  usage: 'reset --env candidate',
  summary:
    'wipe candidate database, rerun migrations, and re-apply recorded flags (candidate only)',
  flags: ['env'],
  parse(line) {
    const refusals: Notice[] = [];
    for (const extra of line.positionals) {
      refusals.push({ code: 'usage', message: `unexpected argument "${extra}"` });
    }
    const [env] = line.values.get('env') ?? [];
    if (env === undefined) {
      refusals.push({ code: 'usage', message: '--env is required' });
    } else if (!isValidEnvName(env)) {
      refusals.push({ code: 'usage', message: `--env "${env}" must match /^[a-z][a-z0-9-]*$/` });
    }
    if (refusals.length > 0 || env === undefined) return { input: null, refusals };
    return { input: { env }, refusals: [] };
  },
  async preflight(input, ctx) {
    if (input.env !== ALLOWED_RESET_ENV) {
      return [
        {
          code: 'reset-env-forbidden',
          message: `reset is only permitted for environment "${ALLOWED_RESET_ENV}", refused "${input.env}"`,
        },
      ];
    }
    const [record, service] = await Promise.all([
      ctx.ports.state.loadEnv(input.env),
      ctx.ports.runtime.inspectService(input.env),
    ]);
    if (record?.active === undefined || record.active === null) {
      return [
        {
          code: 'no-active-deployment',
          message: `environment "${input.env}" has no active deployment to reset`,
        },
      ];
    }
    if (service === undefined || !service.running) {
      return [
        {
          code: 'service-not-running',
          message: `service for environment "${input.env}" is not running`,
        },
      ];
    }
    if (!record.active.release.migrations || record.active.release.migrationCommand.length === 0) {
      return [
        {
          code: 'no-migration-command',
          message: `cannot reset "${input.env}": active release ${record.active.release.app}@${record.active.release.version} declares no migration command`,
        },
      ];
    }
    return verifyResetSecrets(record.active.release, input.env, ctx);
  },
  async run(input, ctx, dryRun): Promise<Outcome<ResetData>> {
    if (dryRun) {
      const [record, service] = await Promise.all([
        ctx.ports.state.loadEnv(input.env),
        ctx.ports.runtime.inspectService(input.env),
      ]);
      if (record?.active === undefined || record.active === null || service === undefined) {
        throw new Error(`active deployment disappeared after preflight for "${input.env}"`);
      }
      const active = record.active;
      const { events, warnings } = await ctx.ports.events.read(input.env);
      const environment: Environment = {
        name: input.env,
        status: 'healthy',
        active,
        previous: record.history.at(-1) ?? null,
        migrationBarrier: record.migrationBarrier,
        flags: record.flags,
        recentEvents: events.slice(-10),
      };
      return {
        ok: true,
        data: { dryRun: true, deployment: active, flags: record.flags, environment, event: null },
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
      const release = active.release;

      /** Records `deploy.failed` with `payload.reset: true` and returns `degraded`. */
      const failReset = async (
        code: string,
        reason: string,
        health: EndpointCheck = active.health,
        ready: EndpointCheck = active.ready,
        payload: Readonly<Record<string, unknown>> = {},
      ): Promise<Outcome<ResetData>> => {
        const failedAt = ctx.ports.clock.now();
        const failedEvent: PlatformEvent = {
          v: EVENT_SCHEMA_VERSION,
          id: ctx.ports.clock.nextId('evt'),
          kind: 'deploy.failed',
          time: failedAt,
          env: input.env,
          digest: release.digest,
          requirements: release.requirements,
          payload: {
            app: release.app,
            version: release.version,
            reset: true,
            reason,
            ...payload,
          },
        };
        await ctx.ports.events.append(failedEvent);
        const { events, warnings } = await ctx.ports.events.read(input.env);
        return {
          ok: false,
          data: {
            dryRun: false,
            deployment: { ...active, health, ready, error: reason },
            flags: record.flags,
            environment: {
              name: input.env,
              status: 'degraded',
              active,
              previous: record.history.at(-1) ?? null,
              migrationBarrier: record.migrationBarrier,
              flags: record.flags,
              recentEvents: events.slice(-10),
            },
            event: failedEvent,
          },
          refusals: [{ code, message: reason }],
          warnings,
        };
      };

      if (!release.migrations || release.migrationCommand.length === 0) {
        return failReset(
          'no-migration-command',
          `cannot reset "${input.env}": active release ${release.app}@${release.version} declares no migration command`,
          active.health,
          active.ready,
          { phase: 'reset-preflight' },
        );
      }

      const secretBundle = await ctx.ports.secrets.resolve(release.secrets, input.env);
      if (secretBundle.missing.length > 0) {
        throw new Error(`declared secrets became unavailable: ${secretBundle.missing.join(', ')}`);
      }

      const resetId = ctx.ports.clock.nextId('rst');

      // 1. Drop and recreate the platform-owned candidate database at the Postgres level.
      let db: DatabaseHandle;
      try {
        db = await ctx.ports.runtime.resetDatabase(input.env);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        return failReset('db-reset-failed', reason, active.health, active.ready, {
          phase: 'database-reset',
        });
      }

      const containerEnv: Readonly<Record<string, string>> = {
        APP_ENV: input.env,
        PORT: String(release.port),
        ATELIER_ENV: input.env,
        ATELIER_APP: release.app,
        ATELIER_RELEASE_VERSION: release.version,
        ATELIER_RELEASE_DIGEST: release.digest,
        ATELIER_SECRET_NAMES: release.secrets.join(','),
        DATABASE_URL: db.url,
        ...secretBundle.values,
      };

      // 2. Rerun active release migrations on the fresh Postgres database.
      const migration = await ctx.ports.runtime.runTask({
        image: release.digest,
        command: release.migrationCommand,
        vars: containerEnv,
        name: `${input.env}-reset-migrate-${resetId}`,
        network: db.network,
        timeoutMs: ctx.ports.taskTimeoutMs,
      });
      if (migration.timedOut || migration.exitCode !== 0) {
        const reason = migration.timedOut
          ? `migration "${release.migrationCommand.join(' ')}" timed out during reset`
          : `migration "${release.migrationCommand.join(' ')}" exited with code ${String(migration.exitCode)} during reset`;
        return failReset('migration-failed', reason, active.health, active.ready, {
          phase: 'migrations',
          exitCode: migration.exitCode,
          timedOut: migration.timedOut,
        });
      }

      // 3. Re-apply every recorded feature flag through AppConsole and record audit lines.
      const reappliedFlags: Flag[] = [];
      try {
        for (const recorded of record.flags) {
          const res = await ctx.ports.appConsole.setFlag(
            { containerId: service.containerId, app: release.app, env: input.env },
            recorded.name,
            recorded.state,
          );
          const updatedAt = ctx.ports.clock.now();
          await ctx.ports.state.appendAudit(input.env, res.audit);
          reappliedFlags.push({
            name: res.name,
            state: res.state,
            env: input.env,
            updatedAt,
            audit: res.audit,
          });
        }
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        return failReset('flag-reapply-failed', reason, active.health, active.ready, {
          phase: 'flags',
        });
      }

      // 4. Wait for both `/up` (health) and `/ready` (readiness) before reporting healthy.
      let readiness;
      try {
        readiness = await waitForReady(
          ctx.ports.probe,
          service.url,
          release,
          ctx.ports.probeTimeoutMs,
        );
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        return failReset(
          'probe-failed',
          reason,
          { path: release.health, ok: false, status: null },
          { path: release.ready, ok: false, status: null },
          { phase: 'readiness' },
        );
      }
      if (!readiness.ok) {
        const reason = readiness.reason ?? 'service failed readiness checks after reset';
        return failReset('probe-failed', reason, readiness.health, readiness.ready, {
          phase: readiness.failedPhase ?? 'readiness',
        });
      }

      const refreshedDeployment: Deployment = {
        ...active,
        health: readiness.health,
        ready: readiness.ready,
      };
      const updatedRecord: EnvironmentRecord = {
        ...record,
        active: refreshedDeployment,
        migrationBarrier: !release.migrationsBackwardCompatible ? record.migrationBarrier : null,
        flags: reappliedFlags,
      };
      await ctx.ports.state.saveEnv(updatedRecord);

      // 5. Emit `deploy.succeeded` with `payload.reset: true`.
      const finishedAt = ctx.ports.clock.now();
      const event: PlatformEvent = {
        v: EVENT_SCHEMA_VERSION,
        id: ctx.ports.clock.nextId('evt'),
        kind: 'deploy.succeeded',
        time: finishedAt,
        env: input.env,
        digest: release.digest,
        requirements: release.requirements,
        payload: {
          app: release.app,
          version: release.version,
          health: release.health,
          ready: release.ready,
          url: service.url,
          reset: true,
          flagsReapplied: reappliedFlags.map((f) => `${f.name}=${f.state}`),
        },
      };
      await ctx.ports.events.append(event);

      const { events, warnings } = await ctx.ports.events.read(input.env);
      const environment: Environment = {
        name: input.env,
        status: 'healthy',
        active: refreshedDeployment,
        previous: updatedRecord.history.at(-1) ?? null,
        migrationBarrier: updatedRecord.migrationBarrier,
        flags: reappliedFlags,
        recentEvents: events.slice(-10),
      };

      return {
        ok: true,
        data: {
          dryRun: false,
          deployment: refreshedDeployment,
          flags: reappliedFlags,
          environment,
          event,
        },
        refusals: [],
        warnings,
      };
    });
  },
  print({ data }) {
    const lines: string[] = [formatDeployment(data.deployment)];
    for (const fl of data.flags) lines.push(formatFlag(fl));
    if (data.event !== null) lines.push(formatEvent(data.event));
    lines.push(...formatEnvironment(data.environment));
    if (data.dryRun) lines.push('Dry run: database, migrations, and flags were not modified.');
    return `${lines.join('\n')}\n`;
  },
};
