// `atelier-platform status [--env <env>] [--json]`: inspects one or all local environments,
// probing live `/up` and `/ready` endpoints, reading events tolerantly, and printing `Environment`
// domain objects.

import type { Command, Context, Outcome } from '../cli/command.ts';
import type { Notice } from '../cli/notice.ts';
import {
  isValidEnvName,
  type Deployment,
  type EndpointCheck,
  type Environment,
  type EnvironmentStatus,
} from '../domain.ts';
import { formatEnvironment } from '../format.ts';

/** Parsed arguments for `status`. */
interface StatusInput {
  /** Optional single environment filter. */
  readonly env: string | undefined;
}

/** Domain objects returned by `status`. */
interface StatusData {
  /** Inspected environments, sorted by name. */
  readonly environments: readonly Environment[];
}

/**
 * Inspects one environment by combining saved state, live runtime container status, live
 * liveness/readiness probes, and tolerantly read events.
 * @param env Environment name.
 * @param ctx Command context.
 * @returns The `Environment` domain object and any non-fatal event reader warnings.
 */
async function inspectEnvironment(
  env: string,
  ctx: Context,
): Promise<{ readonly environment: Environment; readonly warnings: readonly Notice[] }> {
  const [record, service, eventResult] = await Promise.all([
    ctx.ports.state.loadEnv(env),
    ctx.ports.runtime.inspectService(env),
    ctx.ports.events.read(env),
  ]);
  const recentEvents = eventResult.events.slice(-10);
  const previous = record?.history.at(-1) ?? null;
  const migrationBarrier = record?.migrationBarrier ?? null;
  const flags = record?.flags ?? [];

  if (record?.active === undefined || record.active === null) {
    return {
      environment: {
        name: env,
        status: service === undefined && migrationBarrier === null ? 'empty' : 'degraded',
        active: null,
        previous,
        migrationBarrier,
        flags,
        recentEvents,
      },
      warnings: eventResult.warnings,
    };
  }

  const saved = record.active;
  const running = service !== undefined && service.running;
  const url = service?.url ?? saved.url;
  let health: EndpointCheck = { path: saved.release.health, ok: false, status: null };
  let ready: EndpointCheck = { path: saved.release.ready, ok: false, status: null };
  if (running && url !== '') {
    health = await ctx.ports.probe.check(url, saved.release.health);
    ready =
      saved.release.ready === saved.release.health
        ? health
        : await ctx.ports.probe.check(url, saved.release.ready);
  }
  const active: Deployment = {
    ...saved,
    containerId: service?.containerId ?? saved.containerId,
    url,
    health,
    ready,
    status: running && health.ok && ready.ok ? 'running' : 'failed',
  };
  const status: EnvironmentStatus = running && health.ok && ready.ok ? 'healthy' : 'degraded';
  return {
    environment: { name: env, status, active, previous, migrationBarrier, flags, recentEvents },
    warnings: eventResult.warnings,
  };
}

/** The `status` command. */
export const status: Command<StatusInput, StatusData> = {
  name: 'status',
  usage: 'status [--env <env>]',
  summary: 'show environment health, active deployment, flags, and recent events',
  flags: ['env'],
  parse(line) {
    const refusals: Notice[] = [];
    for (const extra of line.positionals) {
      refusals.push({ code: 'usage', message: `unexpected argument "${extra}"` });
    }
    const [env] = line.values.get('env') ?? [];
    if (env !== undefined && !isValidEnvName(env)) {
      refusals.push({ code: 'usage', message: `--env "${env}" must match /^[a-z][a-z0-9-]*$/` });
    }
    if (refusals.length > 0) return { input: null, refusals };
    return { input: { env }, refusals: [] };
  },
  preflight() {
    return Promise.resolve([]);
  },
  async run(input, ctx): Promise<Outcome<StatusData>> {
    let envNames: readonly string[];
    if (input.env !== undefined) {
      envNames = [input.env];
    } else {
      const [fromState, fromEvents, services] = await Promise.all([
        ctx.ports.state.listEnvs(),
        ctx.ports.events.environments(),
        ctx.ports.runtime.listServices(),
      ]);
      const names = new Set<string>([
        ...fromState,
        ...fromEvents,
        ...services.map((service) => service.env).filter((env) => isValidEnvName(env)),
      ]);
      envNames = [...names].sort();
    }
    const environments: Environment[] = [];
    const warnings: Notice[] = [];
    for (const env of envNames) {
      const inspected = await inspectEnvironment(env, ctx);
      environments.push(inspected.environment);
      warnings.push(...inspected.warnings);
    }
    return { ok: true, data: { environments }, refusals: [], warnings };
  },
  print({ data }) {
    if (data.environments.length === 0) return 'No environments recorded.\n';
    const blocks = data.environments.map((env) => formatEnvironment(env).join('\n'));
    return `${blocks.join('\n\n')}\n`;
  },
};
