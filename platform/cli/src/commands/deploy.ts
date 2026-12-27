// `atelier-platform deploy --env <env> --manifest <file>`: validates the release manifest
// (including required `ready`, fail-closed `migrations`, immutable `image_digest`, and denied
// reserved secrets), verifies all declared secrets in preflight, runs the migration container
// (persisting any incompatible migration barrier immediately), stages the new container under a
// temporary name, waits for `/up` and `/ready`, swaps atomically, and emits `deploy.succeeded` or
// `deploy.failed` (keeping the previous container running on failure).

import { resolve } from 'node:path';
import type { Command, Context, Outcome } from '../cli/command.ts';
import type { Notice } from '../cli/notice.ts';
import {
  EVENT_SCHEMA_VERSION,
  isValidEnvName,
  releaseFromManifest,
  type Deployment,
  type EndpointCheck,
  type Environment,
  type Flag,
  type MigrationBarrier,
  type PlatformEvent,
  type Release,
} from '../domain.ts';
import { formatDeployment, formatEnvironment, formatEvent, formatRelease } from '../format.ts';
import { parseReleaseManifest } from '../manifest.ts';
import { waitForReady } from '../operations/probe-wait.ts';
import type { DatabaseHandle, EnvironmentRecord, RunningService } from '../ports.ts';

/** Parsed arguments for `deploy`. */
interface DeployInput {
  /** Target environment name. */
  readonly env: string;
  /** Path to the release manifest JSON file. */
  readonly manifest: string;
}

/** Domain objects returned by `deploy`. */
interface DeployData {
  /** True when `--dry-run` prevented changes. */
  readonly dryRun: boolean;
  /** The release from the manifest. */
  readonly release: Release;
  /** The resulting (or planned) deployment. */
  readonly deployment: Deployment;
  /** Resulting (or projected) environment snapshot. */
  readonly environment: Environment;
  /** The emitted `deploy.succeeded` or `deploy.failed` event, or null on dry run. */
  readonly event: PlatformEvent | null;
}

/**
 * Builds the container environment map from release metadata and resolved secret values.
 * Secret values stay in memory only and are never returned to callers or printed.
 * @param env Environment name.
 * @param release Release metadata.
 * @param secretValues Resolved secret key-value pairs.
 * @returns Environment map for container execution.
 */
function buildContainerEnv(
  env: string,
  release: Release,
  secretValues: Readonly<Record<string, string>>,
  databaseUrl?: string,
): Readonly<Record<string, string>> {
  return {
    APP_ENV: env,
    PORT: String(release.port),
    ATELIER_ENV: env,
    ATELIER_APP: release.app,
    ATELIER_RELEASE_VERSION: release.version,
    ATELIER_RELEASE_DIGEST: release.digest,
    ATELIER_SECRET_NAMES: release.secrets.join(','),
    ...(databaseUrl === undefined ? {} : { DATABASE_URL: databaseUrl }),
    ...secretValues,
  };
}

/**
 * Merges declared release flags with any already-recorded flag states in an environment.
 * @param existing Previously stored flags.
 * @param declared Flag names declared by the release manifest.
 * @param env Environment name.
 * @param now Timestamp for newly introduced flags.
 * @returns Merged sorted flags.
 */
function mergeFlags(
  existing: readonly Flag[],
  declared: readonly string[],
  env: string,
  now: string,
): readonly Flag[] {
  const byName = new Map<string, Flag>();
  for (const flag of existing) byName.set(flag.name, flag);
  for (const name of declared) {
    if (!byName.has(name)) {
      byName.set(name, { name, state: 'off', env, updatedAt: now });
    }
  }
  return [...byName.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/**
 * Computes the next release history stack and migration barrier after a successful deploy.
 * @param prior Existing environment state (after any migration barrier persistence).
 * @param incoming Release that just succeeded.
 * @param activeBarrier Barrier created by this deploy's incompatible migration, if any.
 * @returns Updated history stack and migration barrier.
 */
function nextHistoryAndBarrier(
  prior: EnvironmentRecord | undefined,
  incoming: Release,
  activeBarrier: MigrationBarrier | null,
): { readonly history: readonly Release[]; readonly migrationBarrier: MigrationBarrier | null } {
  if (activeBarrier !== null) {
    // Incompatible migration ran: pre-barrier releases can never be rolled back to.
    return { history: [], migrationBarrier: activeBarrier };
  }
  const existingBarrier = prior?.migrationBarrier ?? null;
  const activeRelease = prior?.active?.release;
  if (existingBarrier !== null) {
    // If the barrier came from a failed deploy, the previous active release is pre-barrier and
    // must not become a rollback target; once a forward fix succeeds, clear the barrier with no
    // pre-barrier history. If the barrier release itself was active, it is safe as a rollback target.
    if (activeRelease !== undefined && activeRelease.digest === existingBarrier.digest) {
      return { history: [activeRelease], migrationBarrier: null };
    }
    return { history: [], migrationBarrier: null };
  }
  const history = prior?.history ?? [];
  if (activeRelease === undefined || activeRelease.digest === incoming.digest) {
    return { history, migrationBarrier: null };
  }
  return { history: [...history, activeRelease], migrationBarrier: null };
}

/**
 * Loads and validates a manifest file from disk via `StateStore.readText`.
 * @param path Absolute path to the manifest file.
 * @param ctx Command context.
 * @returns Parsed `Release` or validation refusals.
 */
async function loadRelease(
  path: string,
  ctx: Context,
): Promise<
  | { readonly release: Release; readonly refusals: readonly [] }
  | { readonly release: null; readonly refusals: readonly Notice[] }
> {
  const raw = await ctx.ports.state.readText(path);
  if (raw === undefined) {
    return {
      release: null,
      refusals: [{ code: 'manifest-missing', message: `manifest file not found: ${path}` }],
    };
  }
  const parsed = parseReleaseManifest(raw, {
    allowMutableImageRefs: ctx.ports.allowMutableImageRefs === true,
  });
  if (parsed.manifest === null) return { release: null, refusals: parsed.refusals };
  return { release: releaseFromManifest(parsed.manifest), refusals: [] };
}

/**
 * Verifies every secret declared by `release.secrets` can be resolved before any migration runs.
 * @param release Validated release.
 * @param env Target environment name.
 * @param ctx Command context.
 * @returns Refusals (empty when all declared secrets are available).
 */
async function verifySecretsAvailable(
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

/** The `deploy` command. */
export const deploy: Command<DeployInput, DeployData> = {
  name: 'deploy',
  usage: 'deploy --env <env> --manifest <file>',
  summary: 'validate a release manifest, migrate, stage, wait for readiness, and swap',
  flags: ['env', 'manifest'],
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
    const [manifest] = line.values.get('manifest') ?? [];
    if (manifest === undefined) {
      refusals.push({ code: 'usage', message: '--manifest is required' });
    }
    if (refusals.length > 0 || env === undefined || manifest === undefined) {
      return { input: null, refusals };
    }
    return { input: { env, manifest }, refusals: [] };
  },
  async preflight(input, ctx) {
    const manifestPath = resolve(ctx.cwd, input.manifest);
    const loaded = await loadRelease(manifestPath, ctx);
    if (loaded.release === null) return loaded.refusals;
    return verifySecretsAvailable(loaded.release, input.env, ctx);
  },
  async run(input, ctx, dryRun): Promise<Outcome<DeployData>> {
    const manifestPath = resolve(ctx.cwd, input.manifest);
    const loaded = await loadRelease(manifestPath, ctx);
    if (loaded.release === null) {
      throw new Error(`manifest became invalid after preflight: ${manifestPath}`);
    }
    const release = loaded.release;
    if (dryRun) {
      const prior = await ctx.ports.state.loadEnv(input.env);
      const previousRelease = prior?.active?.release ?? null;
      const previousDigest = previousRelease?.digest ?? null;
      const now = ctx.ports.clock.now();
      const deploymentId = ctx.ports.clock.nextId('dep');
      const mergedFlags = mergeFlags(prior?.flags ?? [], release.flags, input.env, now);
      const { events, warnings } = await ctx.ports.events.read(input.env);
      const plannedDeployment: Deployment = {
        id: deploymentId,
        env: input.env,
        release,
        status: 'running',
        deployedAt: now,
        containerId: '(dry-run)',
        url: '',
        health: { path: release.health, ok: true, status: null },
        ready: { path: release.ready, ok: true, status: null },
        previousDigest,
      };
      const plannedEnv: Environment = {
        name: input.env,
        status: 'healthy',
        active: plannedDeployment,
        previous: previousRelease,
        migrationBarrier: prior?.migrationBarrier ?? null,
        flags: mergedFlags,
        recentEvents: events.slice(-10),
      };
      return {
        ok: true,
        data: {
          dryRun: true,
          release,
          deployment: plannedDeployment,
          environment: plannedEnv,
          event: null,
        },
        refusals: [],
        warnings,
      };
    }

    return ctx.ports.state.withEnvLock(input.env, async () => {
      let prior = await ctx.ports.state.loadEnv(input.env);
      const previousRelease = prior?.active?.release ?? null;
      const previousDigest = previousRelease?.digest ?? null;
      const now = ctx.ports.clock.now();
      const deploymentId = ctx.ports.clock.nextId('dep');
      const mergedFlags = mergeFlags(prior?.flags ?? [], release.flags, input.env, now);

      const secretBundle = await ctx.ports.secrets.resolve(release.secrets, input.env);
      if (secretBundle.missing.length > 0) {
        throw new Error(`declared secrets became unavailable: ${secretBundle.missing.join(', ')}`);
      }

      /** Records `deploy.failed` and reports `degraded` while keeping any prior container running. */
      const failDeploy = async (
        code: string,
        reason: string,
        health: EndpointCheck = { path: release.health, ok: false, status: null },
        ready: EndpointCheck = { path: release.ready, ok: false, status: null },
        containerId = '',
        url = '',
        payload: Readonly<Record<string, unknown>> = {},
      ): Promise<Outcome<DeployData>> => {
        const failedAt = ctx.ports.clock.now();
        const failedDeployment: Deployment = {
          id: deploymentId,
          env: input.env,
          release,
          status: 'failed',
          deployedAt: failedAt,
          containerId,
          url,
          health,
          ready,
          previousDigest,
          error: reason,
        };
        const event: PlatformEvent = {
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
            reason,
            ...payload,
          },
        };
        await ctx.ports.events.append(event);
        const { events, warnings } = await ctx.ports.events.read(input.env);
        const latestRecord = await ctx.ports.state.loadEnv(input.env);
        const environment: Environment = {
          name: input.env,
          status: 'degraded',
          active: latestRecord?.active ?? null,
          previous: latestRecord?.history.at(-1) ?? null,
          migrationBarrier: latestRecord?.migrationBarrier ?? null,
          flags: latestRecord?.flags ?? [],
          recentEvents: events.slice(-10),
        };
        return {
          ok: false,
          data: { dryRun: false, release, deployment: failedDeployment, environment, event },
          refusals: [{ code, message: reason }],
          warnings,
        };
      };

      // 0. For candidate environments, provision the platform-owned Postgres 17 container and
      // private network so DATABASE_URL is injected into both migrations and the app container.
      let db: DatabaseHandle | undefined;
      if (input.env === 'candidate') {
        try {
          db = await ctx.ports.runtime.ensureDatabase(input.env);
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          return failDeploy(
            'database-provision-failed',
            reason,
            { path: release.health, ok: false, status: null },
            { path: release.ready, ok: false, status: null },
            '',
            '',
            { phase: 'database' },
          );
        }
      }
      const containerEnv = buildContainerEnv(input.env, release, secretBundle.values, db?.url);

      // 1. Run one-shot migration container when requested by manifest.
      let activeBarrier: MigrationBarrier | null = null;
      if (release.migrations) {
        const migration = await ctx.ports.runtime.runTask({
          image: release.digest,
          command: release.migrationCommand,
          vars: containerEnv,
          name: `${input.env}-migrate-${deploymentId}`,
          ...(db === undefined ? {} : { network: db.network }),
          timeoutMs: ctx.ports.taskTimeoutMs,
        });
        if (migration.timedOut || migration.exitCode !== 0) {
          const reason = migration.timedOut
            ? `migration "${release.migrationCommand.join(' ')}" timed out`
            : `migration "${release.migrationCommand.join(' ')}" exited with code ${String(migration.exitCode)}`;
          return failDeploy(
            'migration-failed',
            reason,
            { path: release.health, ok: false, status: null },
            { path: release.ready, ok: false, status: null },
            '',
            '',
            { phase: 'migrations', exitCode: migration.exitCode, timedOut: migration.timedOut },
          );
        }
        // Persist the migration barrier immediately so a subsequent probe failure cannot allow
        // rolling back across a non-backward-compatible forward-only migration.
        if (!release.migrationsBackwardCompatible) {
          activeBarrier = {
            releaseVersion: release.version,
            digest: release.digest,
            at: ctx.ports.clock.now(),
            reason: `forward-only migration for ${release.app}@${release.version} is not backward-compatible`,
          };
          const barrierRecord: EnvironmentRecord = {
            env: input.env,
            active: prior?.active ?? null,
            history: [],
            migrationBarrier: activeBarrier,
            flags: prior?.flags ?? [],
          };
          await ctx.ports.state.saveEnv(barrierRecord);
          prior = barrierRecord;
        }
      }

      // 2. Stage the new container under a temporary name so the existing container keeps running.
      let staged: RunningService;
      try {
        staged = await ctx.ports.runtime.stageService({
          env: input.env,
          app: release.app,
          version: release.version,
          image: release.digest,
          port: release.port,
          vars: containerEnv,
          ...(db === undefined ? {} : { network: db.network }),
          labels: {
            'atelier.platform.deployment': deploymentId,
            'atelier.platform.requirements': release.requirements.join(','),
          },
        });
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        return failDeploy(
          'container-start-failed',
          reason,
          { path: release.health, ok: false, status: null },
          { path: release.ready, ok: false, status: null },
          '',
          '',
          { phase: 'stage' },
        );
      }

      // 3. Wait for both `/up` (health) and `/ready` (readiness) on the staged container.
      let readiness;
      try {
        readiness = await waitForReady(
          ctx.ports.probe,
          staged.url,
          release,
          ctx.ports.probeTimeoutMs,
        );
      } catch (error) {
        await ctx.ports.runtime
          .removeContainer(staged.containerId, input.env)
          .catch(() => undefined);
        const reason = error instanceof Error ? error.message : String(error);
        return failDeploy(
          'probe-failed',
          reason,
          { path: release.health, ok: false, status: null },
          { path: release.ready, ok: false, status: null },
          staged.containerId,
          staged.url,
          { phase: 'readiness' },
        );
      }
      if (!readiness.ok) {
        await ctx.ports.runtime
          .removeContainer(staged.containerId, input.env)
          .catch(() => undefined);
        const reason = readiness.reason ?? 'service failed readiness checks';
        return failDeploy(
          'probe-failed',
          reason,
          readiness.health,
          readiness.ready,
          staged.containerId,
          staged.url,
          { phase: readiness.failedPhase ?? 'readiness' },
        );
      }

      // 4. Promote the verified staged container (atomic swap removing the old owned container).
      let activeService: RunningService;
      try {
        activeService = await ctx.ports.runtime.promoteService(input.env, staged.containerId);
      } catch (error) {
        await ctx.ports.runtime
          .removeContainer(staged.containerId, input.env)
          .catch(() => undefined);
        const reason = error instanceof Error ? error.message : String(error);
        return failDeploy(
          'container-promote-failed',
          reason,
          readiness.health,
          readiness.ready,
          staged.containerId,
          staged.url,
          { phase: 'promote' },
        );
      }

      // 5. Persist environment state and emit `deploy.succeeded`.
      const finishedAt = ctx.ports.clock.now();
      const deployment: Deployment = {
        id: deploymentId,
        env: input.env,
        release,
        status: 'running',
        deployedAt: finishedAt,
        containerId: activeService.containerId,
        url: activeService.url,
        health: readiness.health,
        ready: readiness.ready,
        previousDigest,
      };
      const { history, migrationBarrier } = nextHistoryAndBarrier(prior, release, activeBarrier);
      const updatedRecord: EnvironmentRecord = {
        env: input.env,
        active: deployment,
        history,
        migrationBarrier,
        flags: mergedFlags,
      };
      await ctx.ports.state.saveEnv(updatedRecord);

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
          url: activeService.url,
          migrations: release.migrations,
        },
      };
      await ctx.ports.events.append(event);

      const { events, warnings } = await ctx.ports.events.read(input.env);
      const environment: Environment = {
        name: input.env,
        status: 'healthy',
        active: deployment,
        previous: history.at(-1) ?? null,
        migrationBarrier,
        flags: mergedFlags,
        recentEvents: events.slice(-10),
      };

      return {
        ok: true,
        data: { dryRun: false, release, deployment, environment, event },
        refusals: [],
        warnings,
      };
    });
  },
  print({ data }) {
    const lines: string[] = [formatRelease(data.release), formatDeployment(data.deployment)];
    if (data.event !== null) lines.push(formatEvent(data.event));
    lines.push(...formatEnvironment(data.environment));
    if (data.dryRun) lines.push('Dry run: no container started and no event written.');
    return `${lines.join('\n')}\n`;
  },
};
