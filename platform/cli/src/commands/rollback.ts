// `atelier-platform rollback --env <env>`: restores the previous release image only (never runs
// migrations), stages and probes `/up` and `/ready` before swapping (zero downtime on failure),
// refuses when a migration barrier or incompatible forward-only migration is present, and writes
// `release.rolled_back`.

import type { Command, Context, Outcome } from '../cli/command.ts';
import type { Notice } from '../cli/notice.ts';
import {
  EVENT_SCHEMA_VERSION,
  isValidEnvName,
  type Deployment,
  type Environment,
  type PlatformEvent,
  type Release,
} from '../domain.ts';
import { formatDeployment, formatEnvironment, formatEvent, formatRelease } from '../format.ts';
import { waitForReady } from '../operations/probe-wait.ts';
import type { DatabaseHandle, EnvironmentRecord, RunningService } from '../ports.ts';

/** Parsed arguments for `rollback`. */
interface RollbackInput {
  /** Target environment name. */
  readonly env: string;
}

/** Domain objects returned by `rollback`. */
interface RollbackData {
  /** True when `--dry-run` prevented changes. */
  readonly dryRun: boolean;
  /** The restored (or planned) release. */
  readonly release: Release;
  /** Digest that was rolled back from. */
  readonly rolledBackFrom: string;
  /** The new active (or failed) deployment. */
  readonly deployment: Deployment;
  /** Resulting environment state. */
  readonly environment: Environment;
  /** The emitted `release.rolled_back` (or `deploy.failed`) event, or null on dry run. */
  readonly event: PlatformEvent | null;
}

/**
 * Verifies every secret declared by the rollback target release is resolvable in preflight.
 * @param target Release being restored.
 * @param env Environment name.
 * @param ctx Command context.
 * @returns Refusals, empty when ready to proceed.
 */
async function verifyTargetSecrets(
  target: Release,
  env: string,
  ctx: Context,
): Promise<readonly Notice[]> {
  if (target.secrets.length === 0) return [];
  try {
    const bundle = await ctx.ports.secrets.resolve(target.secrets, env);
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

/** The `rollback` command. */
export const rollback: Command<RollbackInput, RollbackData> = {
  name: 'rollback',
  usage: 'rollback --env <env>',
  summary: 'restore the previous release image, wait for readiness, and emit release.rolled_back',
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
    const record = await ctx.ports.state.loadEnv(input.env);
    if (record === undefined) {
      return [
        {
          code: 'no-active-deployment',
          message: `environment "${input.env}" has no active deployment to roll back`,
        },
      ];
    }
    if (record.migrationBarrier !== null) {
      return [
        {
          code: 'migration-not-backward-compatible',
          message: `cannot roll back "${input.env}": ${record.migrationBarrier.reason} (use expand-then-contract migrations or deploy a forward fix)`,
        },
      ];
    }
    if (record.active === null) {
      return [
        {
          code: 'no-active-deployment',
          message: `environment "${input.env}" has no active deployment to roll back`,
        },
      ];
    }
    if (record.active.release.migrations && !record.active.release.migrationsBackwardCompatible) {
      return [
        {
          code: 'migration-not-backward-compatible',
          message: `cannot roll back ${record.active.release.app}@${record.active.release.version}: its forward-only migration is marked not backward-compatible (use expand-then-contract migrations or deploy a forward fix)`,
        },
      ];
    }
    const target = record.history.at(-1);
    if (target === undefined) {
      return [
        {
          code: 'no-previous-release',
          message: `environment "${input.env}" has no previous release to roll back to`,
        },
      ];
    }
    return verifyTargetSecrets(target, input.env, ctx);
  },
  async run(input, ctx, dryRun): Promise<Outcome<RollbackData>> {
    if (dryRun) {
      const record = await ctx.ports.state.loadEnv(input.env);
      const target = record?.history.at(-1);
      if (record?.active === undefined || record.active === null || target === undefined) {
        throw new Error(`rollback target disappeared after preflight for "${input.env}"`);
      }
      const rolledBackFrom = record.active.release.digest;
      const remainingHistory = record.history.slice(0, -1);
      const deploymentId = ctx.ports.clock.nextId('dep');
      const now = ctx.ports.clock.now();
      const { events, warnings } = await ctx.ports.events.read(input.env);
      const plannedDeployment: Deployment = {
        id: deploymentId,
        env: input.env,
        release: target,
        status: 'running',
        deployedAt: now,
        containerId: '(dry-run)',
        url: '',
        health: { path: target.health, ok: true, status: null },
        ready: { path: target.ready, ok: true, status: null },
        previousDigest: rolledBackFrom,
      };
      const plannedEnv: Environment = {
        name: input.env,
        status: 'healthy',
        active: plannedDeployment,
        previous: remainingHistory.at(-1) ?? null,
        migrationBarrier: record.migrationBarrier,
        flags: record.flags,
        recentEvents: events.slice(-10),
      };
      return {
        ok: true,
        data: {
          dryRun: true,
          release: target,
          rolledBackFrom,
          deployment: plannedDeployment,
          environment: plannedEnv,
          event: null,
        },
        refusals: [],
        warnings,
      };
    }

    return ctx.ports.state.withEnvLock(input.env, async () => {
      const record = await ctx.ports.state.loadEnv(input.env);
      const target = record?.history.at(-1);
      if (record?.active === undefined || record.active === null || target === undefined) {
        throw new Error(`rollback target disappeared after preflight for "${input.env}"`);
      }
      const rolledBackFrom = record.active.release.digest;
      const remainingHistory = record.history.slice(0, -1);
      const deploymentId = ctx.ports.clock.nextId('dep');

      /** Returns a refusal message if `rec` carries an incompatible forward-only migration barrier. */
      const barrierReason = (rec: EnvironmentRecord | undefined): string | undefined => {
        if (rec === undefined) return undefined;
        if (rec.migrationBarrier !== null) {
          return `cannot roll back "${input.env}": ${rec.migrationBarrier.reason} (use expand-then-contract migrations or deploy a forward fix)`;
        }
        if (
          rec.active !== null &&
          rec.active.release.migrations &&
          !rec.active.release.migrationsBackwardCompatible
        ) {
          return `cannot roll back ${rec.active.release.app}@${rec.active.release.version}: its forward-only migration is marked not backward-compatible (use expand-then-contract migrations or deploy a forward fix)`;
        }
        return undefined;
      };

      const initialBarrier = barrierReason(record);
      if (initialBarrier !== undefined) {
        const { events, warnings } = await ctx.ports.events.read(input.env);
        const failedAt = ctx.ports.clock.now();
        const failedDeployment: Deployment = {
          id: deploymentId,
          env: input.env,
          release: target,
          status: 'failed',
          deployedAt: failedAt,
          containerId: '',
          url: '',
          health: { path: target.health, ok: false, status: null },
          ready: { path: target.ready, ok: false, status: null },
          previousDigest: rolledBackFrom,
          error: initialBarrier,
        };
        return {
          ok: false,
          data: {
            dryRun: false,
            release: target,
            rolledBackFrom,
            deployment: failedDeployment,
            environment: {
              name: input.env,
              status: 'degraded',
              active: record.active,
              previous: null,
              migrationBarrier: record.migrationBarrier,
              flags: record.flags,
              recentEvents: events.slice(-10),
            },
            event: null,
          },
          refusals: [{ code: 'migration-not-backward-compatible', message: initialBarrier }],
          warnings,
        };
      }

      const secretBundle = await ctx.ports.secrets.resolve(target.secrets, input.env);
      if (secretBundle.missing.length > 0) {
        throw new Error(`declared secrets became unavailable: ${secretBundle.missing.join(', ')}`);
      }
      let db: DatabaseHandle | undefined;
      if (input.env === 'candidate') {
        try {
          db = await ctx.ports.runtime.ensureDatabase(input.env);
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          const failedAt = ctx.ports.clock.now();
          const failedDeployment: Deployment = {
            id: deploymentId,
            env: input.env,
            release: target,
            status: 'failed',
            deployedAt: failedAt,
            containerId: '',
            url: '',
            health: { path: target.health, ok: false, status: null },
            ready: { path: target.ready, ok: false, status: null },
            previousDigest: rolledBackFrom,
            error: reason,
          };
          const event: PlatformEvent = {
            v: EVENT_SCHEMA_VERSION,
            id: ctx.ports.clock.nextId('evt'),
            kind: 'deploy.failed',
            time: failedAt,
            env: input.env,
            digest: target.digest,
            requirements: target.requirements,
            payload: { phase: 'rollback-database', fromDigest: rolledBackFrom, reason },
          };
          await ctx.ports.events.append(event);
          const { events, warnings } = await ctx.ports.events.read(input.env);
          return {
            ok: false,
            data: {
              dryRun: false,
              release: target,
              rolledBackFrom,
              deployment: failedDeployment,
              environment: {
                name: input.env,
                status: 'degraded',
                active: record.active,
                previous: target,
                migrationBarrier: record.migrationBarrier,
                flags: record.flags,
                recentEvents: events.slice(-10),
              },
              event,
            },
            refusals: [{ code: 'database-provision-failed', message: reason }],
            warnings,
          };
        }
      }
      const containerEnv: Readonly<Record<string, string>> = {
        APP_ENV: input.env,
        PORT: String(target.port),
        ATELIER_ENV: input.env,
        ATELIER_APP: target.app,
        ATELIER_RELEASE_VERSION: target.version,
        ATELIER_RELEASE_DIGEST: target.digest,
        ATELIER_SECRET_NAMES: target.secrets.join(','),
        ...(db === undefined ? {} : { DATABASE_URL: db.url }),
        ...secretBundle.values,
      };

      // 1. Stage previous image under temporary name; current active container stays running.
      let staged: RunningService;
      try {
        staged = await ctx.ports.runtime.stageService({
          env: input.env,
          app: target.app,
          version: target.version,
          image: target.digest,
          port: target.port,
          vars: containerEnv,
          ...(db === undefined ? {} : { network: db.network }),
          labels: {
            'atelier.platform.deployment': deploymentId,
            'atelier.platform.rollback-from': rolledBackFrom,
          },
        });
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        const failedAt = ctx.ports.clock.now();
        const failedDeployment: Deployment = {
          id: deploymentId,
          env: input.env,
          release: target,
          status: 'failed',
          deployedAt: failedAt,
          containerId: '',
          url: '',
          health: { path: target.health, ok: false, status: null },
          ready: { path: target.ready, ok: false, status: null },
          previousDigest: rolledBackFrom,
          error: reason,
        };
        const event: PlatformEvent = {
          v: EVENT_SCHEMA_VERSION,
          id: ctx.ports.clock.nextId('evt'),
          kind: 'deploy.failed',
          time: failedAt,
          env: input.env,
          digest: target.digest,
          requirements: target.requirements,
          payload: { phase: 'rollback-stage', fromDigest: rolledBackFrom, reason },
        };
        await ctx.ports.events.append(event);
        const { events, warnings } = await ctx.ports.events.read(input.env);
        return {
          ok: false,
          data: {
            dryRun: false,
            release: target,
            rolledBackFrom,
            deployment: failedDeployment,
            environment: {
              name: input.env,
              status: 'degraded',
              active: record.active,
              previous: target,
              migrationBarrier: record.migrationBarrier,
              flags: record.flags,
              recentEvents: events.slice(-10),
            },
            event,
          },
          refusals: [{ code: 'rollback-failed', message: reason }],
          warnings,
        };
      }

      // 2. Probe staged container on `/up` and `/ready` before swapping.
      let readiness;
      try {
        readiness = await waitForReady(
          ctx.ports.probe,
          staged.url,
          target,
          ctx.ports.probeTimeoutMs,
        );
      } catch (error) {
        await ctx.ports.runtime
          .removeContainer(staged.containerId, input.env)
          .catch(() => undefined);
        const reason = error instanceof Error ? error.message : String(error);
        const failedAt = ctx.ports.clock.now();
        const failedDeployment: Deployment = {
          id: deploymentId,
          env: input.env,
          release: target,
          status: 'failed',
          deployedAt: failedAt,
          containerId: staged.containerId,
          url: staged.url,
          health: { path: target.health, ok: false, status: null },
          ready: { path: target.ready, ok: false, status: null },
          previousDigest: rolledBackFrom,
          error: reason,
        };
        const event: PlatformEvent = {
          v: EVENT_SCHEMA_VERSION,
          id: ctx.ports.clock.nextId('evt'),
          kind: 'deploy.failed',
          time: failedAt,
          env: input.env,
          digest: target.digest,
          requirements: target.requirements,
          payload: { phase: 'readiness', fromDigest: rolledBackFrom, reason },
        };
        await ctx.ports.events.append(event);
        const { events, warnings } = await ctx.ports.events.read(input.env);
        return {
          ok: false,
          data: {
            dryRun: false,
            release: target,
            rolledBackFrom,
            deployment: failedDeployment,
            environment: {
              name: input.env,
              status: 'degraded',
              active: record.active,
              previous: target,
              migrationBarrier: record.migrationBarrier,
              flags: record.flags,
              recentEvents: events.slice(-10),
            },
            event,
          },
          refusals: [{ code: 'probe-failed', message: reason }],
          warnings,
        };
      }
      if (!readiness.ok) {
        await ctx.ports.runtime
          .removeContainer(staged.containerId, input.env)
          .catch(() => undefined);
        const reason = readiness.reason ?? 'rollback target failed readiness checks';
        const failedAt = ctx.ports.clock.now();
        const failedDeployment: Deployment = {
          id: deploymentId,
          env: input.env,
          release: target,
          status: 'failed',
          deployedAt: failedAt,
          containerId: staged.containerId,
          url: staged.url,
          health: readiness.health,
          ready: readiness.ready,
          previousDigest: rolledBackFrom,
          error: reason,
        };
        const event: PlatformEvent = {
          v: EVENT_SCHEMA_VERSION,
          id: ctx.ports.clock.nextId('evt'),
          kind: 'deploy.failed',
          time: failedAt,
          env: input.env,
          digest: target.digest,
          requirements: target.requirements,
          payload: {
            phase: readiness.failedPhase ?? 'readiness',
            fromDigest: rolledBackFrom,
            reason,
          },
        };
        await ctx.ports.events.append(event);
        const { events, warnings } = await ctx.ports.events.read(input.env);
        return {
          ok: false,
          data: {
            dryRun: false,
            release: target,
            rolledBackFrom,
            deployment: failedDeployment,
            environment: {
              name: input.env,
              status: 'degraded',
              active: record.active,
              previous: target,
              migrationBarrier: record.migrationBarrier,
              flags: record.flags,
              recentEvents: events.slice(-10),
            },
            event,
          },
          refusals: [{ code: 'probe-failed', message: reason }],
          warnings,
        };
      }

      // 2.5 Re-read and re-check the migration barrier immediately before promoting.
      const latestBeforePromote = await ctx.ports.state.loadEnv(input.env);
      const lateBarrier = barrierReason(latestBeforePromote);
      if (lateBarrier !== undefined) {
        await ctx.ports.runtime
          .removeContainer(staged.containerId, input.env)
          .catch(() => undefined);
        const failedAt = ctx.ports.clock.now();
        const failedDeployment: Deployment = {
          id: deploymentId,
          env: input.env,
          release: target,
          status: 'failed',
          deployedAt: failedAt,
          containerId: staged.containerId,
          url: staged.url,
          health: readiness.health,
          ready: readiness.ready,
          previousDigest: rolledBackFrom,
          error: lateBarrier,
        };
        const event: PlatformEvent = {
          v: EVENT_SCHEMA_VERSION,
          id: ctx.ports.clock.nextId('evt'),
          kind: 'deploy.failed',
          time: failedAt,
          env: input.env,
          digest: target.digest,
          requirements: target.requirements,
          payload: { phase: 'rollback-barrier', fromDigest: rolledBackFrom, reason: lateBarrier },
        };
        await ctx.ports.events.append(event);
        const { events, warnings } = await ctx.ports.events.read(input.env);
        return {
          ok: false,
          data: {
            dryRun: false,
            release: target,
            rolledBackFrom,
            deployment: failedDeployment,
            environment: {
              name: input.env,
              status: 'degraded',
              active: latestBeforePromote?.active ?? record.active,
              previous: latestBeforePromote?.history.at(-1) ?? null,
              migrationBarrier: latestBeforePromote?.migrationBarrier ?? null,
              flags: latestBeforePromote?.flags ?? record.flags,
              recentEvents: events.slice(-10),
            },
            event,
          },
          refusals: [{ code: 'migration-not-backward-compatible', message: lateBarrier }],
          warnings,
        };
      }

      // 3. Promote staged container, replacing the old container with zero downtime.
      let activeService: RunningService;
      try {
        activeService = await ctx.ports.runtime.promoteService(input.env, staged.containerId);
      } catch (error) {
        await ctx.ports.runtime
          .removeContainer(staged.containerId, input.env)
          .catch(() => undefined);
        const reason = error instanceof Error ? error.message : String(error);
        const failedAt = ctx.ports.clock.now();
        const failedDeployment: Deployment = {
          id: deploymentId,
          env: input.env,
          release: target,
          status: 'failed',
          deployedAt: failedAt,
          containerId: staged.containerId,
          url: staged.url,
          health: readiness.health,
          ready: readiness.ready,
          previousDigest: rolledBackFrom,
          error: reason,
        };
        const event: PlatformEvent = {
          v: EVENT_SCHEMA_VERSION,
          id: ctx.ports.clock.nextId('evt'),
          kind: 'deploy.failed',
          time: failedAt,
          env: input.env,
          digest: target.digest,
          requirements: target.requirements,
          payload: { phase: 'rollback-promote', fromDigest: rolledBackFrom, reason },
        };
        await ctx.ports.events.append(event);
        const { events, warnings } = await ctx.ports.events.read(input.env);
        return {
          ok: false,
          data: {
            dryRun: false,
            release: target,
            rolledBackFrom,
            deployment: failedDeployment,
            environment: {
              name: input.env,
              status: 'degraded',
              active: latestBeforePromote?.active ?? record.active,
              previous: target,
              migrationBarrier: latestBeforePromote?.migrationBarrier ?? record.migrationBarrier,
              flags: latestBeforePromote?.flags ?? record.flags,
              recentEvents: events.slice(-10),
            },
            event,
          },
          refusals: [{ code: 'rollback-promote-failed', message: reason }],
          warnings,
        };
      }
      const finishedAt = ctx.ports.clock.now();
      const deployment: Deployment = {
        id: deploymentId,
        env: input.env,
        release: target,
        status: 'running',
        deployedAt: finishedAt,
        containerId: activeService.containerId,
        url: activeService.url,
        health: readiness.health,
        ready: readiness.ready,
        previousDigest: rolledBackFrom,
      };
      const updatedRecord: EnvironmentRecord = {
        env: input.env,
        active: deployment,
        history: remainingHistory,
        migrationBarrier: record.migrationBarrier,
        flags: record.flags,
      };
      await ctx.ports.state.saveEnv(updatedRecord);

      const event: PlatformEvent = {
        v: EVENT_SCHEMA_VERSION,
        id: ctx.ports.clock.nextId('evt'),
        kind: 'release.rolled_back',
        time: finishedAt,
        env: input.env,
        digest: target.digest,
        requirements: target.requirements,
        payload: {
          app: target.app,
          version: target.version,
          fromDigest: rolledBackFrom,
          toDigest: target.digest,
          health: target.health,
          ready: target.ready,
          url: activeService.url,
        },
      };
      await ctx.ports.events.append(event);

      const { events, warnings } = await ctx.ports.events.read(input.env);
      const environment: Environment = {
        name: input.env,
        status: 'healthy',
        active: deployment,
        previous: remainingHistory.at(-1) ?? null,
        migrationBarrier: record.migrationBarrier,
        flags: record.flags,
        recentEvents: events.slice(-10),
      };

      return {
        ok: true,
        data: {
          dryRun: false,
          release: target,
          rolledBackFrom,
          deployment,
          environment,
          event,
        },
        refusals: [],
        warnings,
      };
    });
  },
  print({ data }) {
    const lines: string[] = [
      `Rolled back from ${data.rolledBackFrom}`,
      formatRelease(data.release),
      formatDeployment(data.deployment),
    ];
    if (data.event !== null) lines.push(formatEvent(data.event));
    lines.push(...formatEnvironment(data.environment));
    if (data.dryRun) lines.push('Dry run: no container restarted and no event written.');
    return `${lines.join('\n')}\n`;
  },
};
