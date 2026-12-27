// OCI container runtime adapters for Docker and Podman, plus the container-exec `AppConsole`
// adapter. Enforces local-daemon-only checks, container ownership label verification before
// replace/remove/exec, zero-downtime staging swaps, sanitized errors, and `-e KEY` secret
// forwarding (values never appear in argv, labels, or error messages).

import { randomUUID } from 'node:crypto';
import { isValidEnvName } from '../domain.ts';
import { isObject, readBoolean, readString } from '../json.ts';
import type {
  AppConsole,
  AppConsoleTarget,
  Clock,
  DatabaseHandle,
  RunningService,
  RunTaskSpec,
  Runtime,
  StartServiceSpec,
  TaskResult,
} from '../ports.ts';
import { realProcessRunner, type ProcessRunner } from './process.ts';

/** Supported OCI container CLI binaries. */
export type OciBinary = 'docker' | 'podman';

/** Options for constructing a Docker or Podman runtime adapter. */
export interface OciRuntimeOptions {
  /** Container name and label namespace (defaults to `atelier-platform`). */
  readonly namespace?: string;
  /** Process runner seam (defaults to real `execFile`). */
  readonly runner?: ProcessRunner;
  /** Base environment merged with container env vars (defaults to `process.env`). */
  readonly baseEnv?: Readonly<Record<string, string | undefined>>;
}

/** Options for constructing the container-exec `AppConsole` adapter. */
export interface ContainerExecOptions {
  /** Container CLI binary (`docker` or `podman`). */
  readonly binary: OciBinary;
  /** Clock used for constructing audit lines from validated fields. */
  readonly clock: Clock;
  /** Container namespace verified on ownership labels (defaults to `atelier-platform`). */
  readonly namespace?: string;
  /** Process runner seam (defaults to real `execFile`). */
  readonly runner?: ProcessRunner;
  /** Base environment checked for local daemon constraints (defaults to `process.env`). */
  readonly baseEnv?: Readonly<Record<string, string | undefined>>;
}

/** Default container namespace. */
const DEFAULT_NAMESPACE = 'atelier-platform';

/** Digest-pinned PostgreSQL 17 Alpine image provisioned for candidate environments. */
const POSTGRES_IMAGE_DIGEST =
  'postgres@sha256:742f40ea20b9ff2ff31db5458d127452988a2164df9e17441e191f3b72252193';

/** Label keys owned by Atelier Platform. */
const LABEL_MANAGED = 'atelier.platform.managed';
const LABEL_NAMESPACE = 'atelier.platform.namespace';
const LABEL_ENV = 'atelier.platform.env';
const LABEL_APP = 'atelier.platform.app';
const LABEL_VERSION = 'atelier.platform.version';
const LABEL_IMAGE = 'atelier.platform.image';
const LABEL_PORT = 'atelier.platform.port';
const LABEL_ROLE = 'atelier.platform.role';

/** Pattern for a safe local Unix socket URI (no remote host, no `..` traversal). */
const LOCAL_UNIX_SOCKET = /^unix:\/\/\/[^\s]+$/;

/**
 * Refuses execution when daemon selection env vars point away from the local daemon.
 * - Docker: `DOCKER_HOST` must be unset or a local `unix:///` socket; `DOCKER_CONTEXT` must be
 *   unset or `"default"`.
 * - Podman: `CONTAINER_CONNECTION` and `CONTAINER_HOST` must both be unset/empty.
 * @param binary OCI CLI binary (`docker` or `podman`).
 * @param env Host environment map.
 * @throws {Error} When a remote daemon host, connection, or non-default context is configured.
 */
function assertLocalDaemon(
  binary: OciBinary,
  env: Readonly<Record<string, string | undefined>>,
): void {
  if (binary === 'podman') {
    for (const key of ['CONTAINER_CONNECTION', 'CONTAINER_HOST'] as const) {
      const value = env[key]?.trim();
      if (value !== undefined && value !== '') {
        throw new Error(`refusing podman command: ${key} must be unset (local podman daemon only)`);
      }
    }
    return;
  }
  const dockerHost = env['DOCKER_HOST']?.trim();
  if (dockerHost !== undefined && dockerHost !== '') {
    if (!LOCAL_UNIX_SOCKET.test(dockerHost) || dockerHost.includes('..')) {
      throw new Error(
        'refusing docker command: DOCKER_HOST must be unset or a local unix:/// socket',
      );
    }
  }
  const context = env['DOCKER_CONTEXT']?.trim();
  if (context !== undefined && context !== '' && context !== 'default') {
    throw new Error(
      'refusing docker command: DOCKER_CONTEXT must be unset or "default" (local daemon only)',
    );
  }
}

/**
 * Prepends `--context default` on every Docker CLI call so a saved non-default Docker context in
 * `~/.docker/config.json` can never redirect local operations.
 * @param binary OCI CLI binary.
 * @param args Subcommand and arguments.
 * @returns Full argument array.
 */
function ociArgs(binary: OciBinary, args: readonly string[]): readonly string[] {
  return binary === 'docker' ? ['--context', 'default', ...args] : args;
}

/**
 * Builds the private network name for an environment within a namespace.
 * @param namespace Namespace prefix.
 * @param env Environment name.
 * @returns Network name.
 */
function envNetworkName(namespace: string, env: string): string {
  return `${namespace}-${env}-net`;
}

/**
 * Builds the platform-owned Postgres container name for an environment within a namespace.
 * @param namespace Namespace prefix.
 * @param env Environment name.
 * @returns Database container name.
 */
function databaseContainerName(namespace: string, env: string): string {
  return `${namespace}-${env}-db`;
}

/**
 * Builds the safe PostgreSQL database identifier for a validated environment name.
 * @param env Validated environment name (`^[a-z][a-z0-9-]*$`).
 * @returns Safe SQL database identifier (`atelier_<env>`).
 */
function databaseIdentifier(env: string): string {
  return `atelier_${env.replaceAll('-', '_')}`;
}

/**
 * Sleeps for `ms` milliseconds.
 * @param ms Delay in milliseconds.
 * @returns Promise resolved after `ms`.
 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Parses ownership labels from `docker network inspect` / `podman network inspect` JSON output.
 * @param stdout JSON text returned by `network inspect`.
 * @returns Label map, or undefined if empty/invalid.
 */
function parseNetworkLabels(stdout: string): Readonly<Record<string, string>> | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed) || parsed.length === 0) return undefined;
  const item: unknown = parsed[0];
  if (!isObject(item)) return undefined;
  return extractLabels(item['Labels']);
}

/**
 * Builds a temporary backup container name used while swapping out an active container.
 * @param namespace Namespace prefix.
 * @param env Environment name.
 * @returns Temporary backup container name.
 */
function backupContainerName(namespace: string, env: string): string {
  return `${namespace}-${env}-prev-${randomUUID().replaceAll('-', '').slice(0, 8)}`;
}

/**
 * Builds deterministic active container name for an environment within a namespace.
 * @param namespace Namespace prefix.
 * @param env Environment name.
 * @returns Container name.
 */
function serviceContainerName(namespace: string, env: string): string {
  return `${namespace}-${env}`;
}

/**
 * Builds a temporary staging container name for zero-downtime replacement.
 * @param namespace Namespace prefix.
 * @param env Environment name.
 * @returns Temporary staging container name.
 */
function stagingContainerName(namespace: string, env: string): string {
  return `${namespace}-${env}-stage-${randomUUID().replaceAll('-', '').slice(0, 8)}`;
}

/**
 * Asserts that an environment name is safe for container naming and filtering.
 * @param env Environment name.
 * @throws {Error} When the environment name is invalid.
 */
function assertEnvName(env: string): void {
  if (!isValidEnvName(env)) {
    throw new Error(`invalid environment name "${env}"`);
  }
}

/**
 * Verifies that an inspected container carries Atelier Platform's ownership labels for the
 * expected namespace and environment.
 * @param service Inspected container.
 * @param namespace Expected namespace.
 * @param env Expected environment name.
 * @param action Operation being attempted (for error message).
 * @throws {Error} When ownership labels do not match.
 */
function assertOwnership(
  service: RunningService,
  namespace: string,
  env: string,
  action: string,
): void {
  const managed = service.labels[LABEL_MANAGED] === 'true';
  const nsMatch = service.labels[LABEL_NAMESPACE] === namespace;
  const envMatch = service.labels[LABEL_ENV] === env;
  if (!managed || !nsMatch || !envMatch) {
    throw new Error(
      `refusing to ${action} container "${service.name || service.containerId}": missing expected ownership labels for ${namespace}/${env}`,
    );
  }
}

/**
 * Builds `-e KEY` flags (never values) and child environment map for forwarding variables into a
 * container without exposing secret values in argv.
 * @param vars Variables to forward.
 * @param baseEnv Base host environment.
 * @returns CLI args and merged child process environment.
 */
function buildEnvForwarding(
  vars: Readonly<Record<string, string>>,
  baseEnv: Readonly<Record<string, string | undefined>>,
): {
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
} {
  const args: string[] = [];
  const env: Record<string, string | undefined> = { ...baseEnv };
  for (const [key, value] of Object.entries(vars)) {
    args.push('-e', key);
    env[key] = value;
  }
  return { args, env };
}

/**
 * Extracts string-to-string labels from a parsed inspect object.
 * @param raw Raw `Config.Labels` value.
 * @returns Normalized string label map.
 */
function extractLabels(raw: unknown): Readonly<Record<string, string>> {
  if (!isObject(raw)) return {};
  const labels: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'string') labels[key] = value;
  }
  return labels;
}

/**
 * Extracts the published host port for `containerPort/tcp` from `NetworkSettings.Ports`.
 * @param networkSettings Raw `NetworkSettings` object.
 * @param containerPort Container TCP port number.
 * @returns Host port string, or undefined if not published.
 */
function extractHostPort(networkSettings: unknown, containerPort: string): string | undefined {
  if (!isObject(networkSettings)) return undefined;
  const ports = networkSettings['Ports'];
  if (!isObject(ports)) return undefined;
  const bindings = ports[`${containerPort}/tcp`];
  if (!Array.isArray(bindings) || bindings.length === 0) return undefined;
  const first: unknown = bindings[0];
  if (!isObject(first)) return undefined;
  const hostPort = readString(first, 'HostPort');
  return hostPort !== undefined && hostPort !== '' ? hostPort : undefined;
}

/**
 * Parses one container entry from `docker inspect` / `podman inspect` JSON output.
 * @param stdout JSON text returned by `inspect`.
 * @returns Parsed `RunningService`, or undefined if the inspect payload is empty.
 * @throws {Error} When the inspect JSON cannot be parsed.
 */
function parseInspectOutput(stdout: string): RunningService | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`failed to parse container inspect JSON: ${detail}`, { cause: error });
  }
  if (!Array.isArray(parsed) || parsed.length === 0) return undefined;
  const item: unknown = parsed[0];
  if (!isObject(item)) return undefined;
  const id = readString(item, 'Id') ?? '';
  const rawName = readString(item, 'Name') ?? '';
  const name = rawName.startsWith('/') ? rawName.slice(1) : rawName;
  const imageId = readString(item, 'Image') ?? '';
  const state = item['State'];
  const running = isObject(state) ? (readBoolean(state, 'Running') ?? false) : false;
  const config = item['Config'];
  const labels = isObject(config) ? extractLabels(config['Labels']) : {};
  const imageFromConfig = isObject(config) ? (readString(config, 'Image') ?? '') : '';
  const image = labels[LABEL_IMAGE] ?? imageFromConfig;
  const env = labels[LABEL_ENV] ?? '';
  const app = labels[LABEL_APP] ?? '';
  const portLabel = labels[LABEL_PORT] ?? '8080';
  const hostPort = extractHostPort(item['NetworkSettings'], portLabel);
  const url = hostPort !== undefined ? `http://127.0.0.1:${hostPort}` : '';
  return {
    containerId: id,
    name,
    env,
    app,
    image,
    imageId,
    running,
    url,
    labels,
  };
}

/**
 * Creates an OCI container runtime adapter for either `docker` or `podman`.
 * @param binary CLI executable name (`docker` or `podman`).
 * @param options Optional namespace and process runner overrides.
 * @returns The `Runtime` adapter.
 */
function createOciRuntime(binary: OciBinary, options: OciRuntimeOptions = {}): Runtime {
  const namespace = options.namespace ?? DEFAULT_NAMESPACE;
  const runner = options.runner ?? realProcessRunner();
  const baseEnv = options.baseEnv ?? process.env;

  /** Inspects a single container by name or ID after verifying local daemon constraints. */
  const inspectRef = async (ref: string): Promise<RunningService | undefined> => {
    assertLocalDaemon(binary, baseEnv);
    const result = await runner.run(binary, ociArgs(binary, ['inspect', ref]), { env: baseEnv });
    if (result.exitCode !== 0) return undefined;
    return parseInspectOutput(result.stdout);
  };

  /** Ensures a digest-pinned, ownership-labelled PostgreSQL 17 container and private network exist for `env`. */
  const ensureDatabase = async (env: string): Promise<DatabaseHandle> => {
    assertLocalDaemon(binary, baseEnv);
    assertEnvName(env);
    const netName = envNetworkName(namespace, env);
    const netInspect = await runner.run(binary, ociArgs(binary, ['network', 'inspect', netName]), {
      env: baseEnv,
    });
    if (netInspect.exitCode === 0) {
      const netLabels = parseNetworkLabels(netInspect.stdout);
      if (
        netLabels === undefined ||
        netLabels[LABEL_MANAGED] !== 'true' ||
        netLabels[LABEL_NAMESPACE] !== namespace ||
        netLabels[LABEL_ENV] !== env
      ) {
        throw new Error(
          `refusing to use network "${netName}": missing expected ownership labels for ${namespace}/${env}`,
        );
      }
    } else {
      const created = await runner.run(
        binary,
        ociArgs(binary, [
          'network',
          'create',
          '--label',
          `${LABEL_MANAGED}=true`,
          '--label',
          `${LABEL_NAMESPACE}=${namespace}`,
          '--label',
          `${LABEL_ENV}=${env}`,
          netName,
        ]),
        { env: baseEnv },
      );
      if (created.exitCode !== 0) {
        throw new Error(
          `${binary} failed to create private network for "${env}" (exit code ${String(created.exitCode)})`,
        );
      }
    }

    const dbCtrName = databaseContainerName(namespace, env);
    const dbName = databaseIdentifier(env);
    let existing = await inspectRef(dbCtrName);
    if (existing !== undefined) {
      assertOwnership(existing, namespace, env, 'use database');
      if (existing.labels[LABEL_ROLE] !== 'database') {
        throw new Error(
          `refusing to use container "${dbCtrName}": missing database role label for ${namespace}/${env}`,
        );
      }
      if (!existing.running) {
        const started = await runner.run(binary, ociArgs(binary, ['start', existing.containerId]), {
          env: baseEnv,
        });
        if (started.exitCode !== 0) {
          throw new Error(
            `${binary} failed to start database container for "${env}" (exit code ${String(started.exitCode)})`,
          );
        }
        existing = await inspectRef(dbCtrName);
      }
    } else {
      const dbForwarding = buildEnvForwarding(
        {
          POSTGRES_HOST_AUTH_METHOD: 'trust',
          POSTGRES_DB: dbName,
          POSTGRES_INITDB_ARGS: '--no-sync',
        },
        baseEnv,
      );
      const started = await runner.run(
        binary,
        ociArgs(binary, [
          'run',
          '-d',
          '--name',
          dbCtrName,
          '--network',
          netName,
          '--label',
          `${LABEL_MANAGED}=true`,
          '--label',
          `${LABEL_NAMESPACE}=${namespace}`,
          '--label',
          `${LABEL_ENV}=${env}`,
          '--label',
          `${LABEL_ROLE}=database`,
          '--label',
          `${LABEL_IMAGE}=${POSTGRES_IMAGE_DIGEST}`,
          ...dbForwarding.args,
          POSTGRES_IMAGE_DIGEST,
        ]),
        { env: dbForwarding.env },
      );
      if (started.exitCode !== 0) {
        throw new Error(
          `${binary} failed to start postgres database for "${env}" (exit code ${String(started.exitCode)})`,
        );
      }
      existing = await inspectRef(dbCtrName);
    }
    if (existing === undefined) {
      throw new Error(`${binary} started "${dbCtrName}" but inspect returned no container`);
    }

    const readyDeadline = Date.now() + 30_000;
    let dbReady = false;
    while (Date.now() < readyDeadline) {
      const probe = await runner.run(
        binary,
        ociArgs(binary, [
          'exec',
          existing.containerId,
          'pg_isready',
          '-h',
          '127.0.0.1',
          '-U',
          'postgres',
          '-d',
          dbName,
        ]),
        { env: baseEnv, timeoutMs: 5_000 },
      );
      if (probe.exitCode === 0) {
        dbReady = true;
        break;
      }
      await sleep(200);
    }
    if (!dbReady) {
      throw new Error(`postgres database for "${env}" did not become ready in time`);
    }

    return {
      containerId: existing.containerId,
      name: dbCtrName,
      network: netName,
      database: dbName,
      url: `postgres://postgres@${dbCtrName}:5432/${dbName}`,
    };
  };

  return {
    kind: binary,
    async runTask(spec: RunTaskSpec): Promise<TaskResult> {
      assertLocalDaemon(binary, baseEnv);
      const forwarding = buildEnvForwarding(spec.vars, baseEnv);
      const args: string[] = ['run', '--rm'];
      if (spec.name !== undefined && spec.name !== '') {
        args.push('--name', `${namespace}-task-${spec.name}`);
      }
      if (spec.network !== undefined && spec.network !== '') {
        args.push('--network', spec.network);
      }
      args.push(
        '--label',
        `${LABEL_MANAGED}=true`,
        '--label',
        `${LABEL_NAMESPACE}=${namespace}`,
        ...forwarding.args,
        spec.image,
        ...spec.command,
      );
      const runOpts =
        spec.timeoutMs === undefined
          ? { env: forwarding.env }
          : { env: forwarding.env, timeoutMs: spec.timeoutMs };
      const result = await runner.run(binary, ociArgs(binary, args), runOpts);
      return { exitCode: result.exitCode, timedOut: result.timedOut === true };
    },
    async stageService(spec: StartServiceSpec): Promise<RunningService> {
      assertLocalDaemon(binary, baseEnv);
      assertEnvName(spec.env);
      const stagedName = stagingContainerName(namespace, spec.env);
      const forwarding = buildEnvForwarding(spec.vars, baseEnv);
      const labels: Record<string, string> = {
        ...spec.labels,
        [LABEL_MANAGED]: 'true',
        [LABEL_NAMESPACE]: namespace,
        [LABEL_ENV]: spec.env,
        [LABEL_APP]: spec.app,
        [LABEL_VERSION]: spec.version,
        [LABEL_IMAGE]: spec.image,
        [LABEL_PORT]: String(spec.port),
      };
      const labelArgs: string[] = [];
      for (const [key, value] of Object.entries(labels)) {
        labelArgs.push('--label', `${key}=${value}`);
      }
      const runArgs: string[] = [
        'run',
        '-d',
        '--name',
        stagedName,
        '-p',
        `127.0.0.1::${String(spec.port)}`,
      ];
      if (spec.network !== undefined && spec.network !== '') {
        runArgs.push('--network', spec.network);
      }
      runArgs.push(...labelArgs, ...forwarding.args, spec.image);
      const started = await runner.run(binary, ociArgs(binary, runArgs), { env: forwarding.env });
      if (started.exitCode !== 0) {
        throw new Error(
          `${binary} failed to stage service for "${spec.env}" (exit code ${String(started.exitCode)})`,
        );
      }
      const inspected = await inspectRef(stagedName);
      if (inspected === undefined) {
        throw new Error(`${binary} staged "${stagedName}" but inspect returned no container`);
      }
      return inspected;
    },
    async promoteService(env: string, stagedContainerId: string): Promise<RunningService> {
      assertLocalDaemon(binary, baseEnv);
      assertEnvName(env);
      const staged = await inspectRef(stagedContainerId);
      if (staged === undefined) {
        throw new Error(`staged container "${stagedContainerId}" does not exist`);
      }
      assertOwnership(staged, namespace, env, 'promote');
      const activeName = serviceContainerName(namespace, env);
      const existing = await inspectRef(activeName);
      let displaced: RunningService | undefined;
      if (existing !== undefined && existing.containerId !== staged.containerId) {
        assertOwnership(existing, namespace, env, 'replace');
        const backupName = backupContainerName(namespace, env);
        const movedAside = await runner.run(
          binary,
          ociArgs(binary, ['rename', existing.containerId, backupName]),
          { env: baseEnv },
        );
        if (movedAside.exitCode !== 0) {
          throw new Error(
            `${binary} failed to prepare replacement swap for "${env}" (exit code ${String(movedAside.exitCode)})`,
          );
        }
        displaced = existing;
      }
      if (staged.name !== activeName) {
        const renamed = await runner.run(
          binary,
          ociArgs(binary, ['rename', staged.containerId, activeName]),
          { env: baseEnv },
        );
        if (renamed.exitCode !== 0) {
          if (displaced !== undefined) {
            await runner
              .run(binary, ociArgs(binary, ['rename', displaced.containerId, activeName]), {
                env: baseEnv,
              })
              .catch(() => undefined);
          }
          throw new Error(
            `${binary} failed to promote staged container for "${env}" (exit code ${String(renamed.exitCode)})`,
          );
        }
      }
      const promoted = await inspectRef(activeName);
      if (promoted === undefined) {
        if (displaced !== undefined) {
          await runner
            .run(binary, ociArgs(binary, ['rename', displaced.containerId, activeName]), {
              env: baseEnv,
            })
            .catch(() => undefined);
        }
        throw new Error(`${binary} promoted "${activeName}" but inspect returned no container`);
      }
      if (displaced !== undefined) {
        await runner
          .run(binary, ociArgs(binary, ['rm', '-f', displaced.containerId]), { env: baseEnv })
          .catch(() => undefined);
      }
      return promoted;
    },
    async removeContainer(containerId: string, env: string): Promise<void> {
      assertLocalDaemon(binary, baseEnv);
      assertEnvName(env);
      const existing = await inspectRef(containerId);
      if (existing === undefined) return;
      assertOwnership(existing, namespace, env, 'remove');
      const removed = await runner.run(
        binary,
        ociArgs(binary, ['rm', '-f', existing.containerId]),
        { env: baseEnv },
      );
      if (removed.exitCode !== 0) {
        throw new Error(
          `${binary} failed to remove container "${containerId}" (exit code ${String(removed.exitCode)})`,
        );
      }
    },
    async stopService(env: string): Promise<void> {
      assertLocalDaemon(binary, baseEnv);
      assertEnvName(env);
      const containerName = serviceContainerName(namespace, env);
      const existing = await inspectRef(containerName);
      if (existing === undefined) return;
      assertOwnership(existing, namespace, env, 'stop');
      const removed = await runner.run(
        binary,
        ociArgs(binary, ['rm', '-f', existing.containerId]),
        { env: baseEnv },
      );
      if (removed.exitCode !== 0) {
        throw new Error(
          `${binary} failed to stop service for "${env}" (exit code ${String(removed.exitCode)})`,
        );
      }
    },
    async inspectService(env: string): Promise<RunningService | undefined> {
      assertLocalDaemon(binary, baseEnv);
      assertEnvName(env);
      const existing = await inspectRef(serviceContainerName(namespace, env));
      if (existing === undefined) return undefined;
      if (
        existing.labels[LABEL_MANAGED] !== 'true' ||
        existing.labels[LABEL_NAMESPACE] !== namespace ||
        existing.labels[LABEL_ENV] !== env
      ) {
        return undefined;
      }
      return existing;
    },
    async listServices(): Promise<readonly RunningService[]> {
      assertLocalDaemon(binary, baseEnv);
      const listed = await runner.run(
        binary,
        ociArgs(binary, [
          'ps',
          '-a',
          '--filter',
          `label=${LABEL_MANAGED}=true`,
          '--filter',
          `label=${LABEL_NAMESPACE}=${namespace}`,
          '--format',
          '{{.Names}}',
        ]),
        { env: baseEnv },
      );
      if (listed.exitCode !== 0) {
        throw new Error(`${binary} failed to list services (exit code ${String(listed.exitCode)})`);
      }
      const names = listed.stdout
        .split('\n')
        .map((line) => line.trim())
        .filter(
          (line) =>
            line !== '' &&
            !line.includes('-stage-') &&
            !line.includes('-prev-') &&
            !line.endsWith('-db'),
        );
      const services: RunningService[] = [];
      for (const name of names) {
        const service = await inspectRef(name);
        if (service !== undefined && service.labels[LABEL_MANAGED] === 'true') {
          services.push(service);
        }
      }
      return services.sort((a, b) => (a.env < b.env ? -1 : a.env > b.env ? 1 : 0));
    },
    ensureDatabase,
    async resetDatabase(env: string): Promise<DatabaseHandle> {
      assertLocalDaemon(binary, baseEnv);
      assertEnvName(env);
      const handle = await ensureDatabase(env);
      const statements = [
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${handle.database}' AND pid <> pg_backend_pid();`,
        `DROP DATABASE IF EXISTS "${handle.database}";`,
        `CREATE DATABASE "${handle.database}";`,
      ];
      for (const sql of statements) {
        const res = await runner.run(
          binary,
          ociArgs(binary, [
            'exec',
            handle.containerId,
            'psql',
            '-U',
            'postgres',
            '-d',
            'postgres',
            '-v',
            'ON_ERROR_STOP=1',
            '-c',
            sql,
          ]),
          { env: baseEnv, timeoutMs: 15_000 },
        );
        if (res.exitCode !== 0) {
          throw new Error(
            `${binary} failed to reset postgres database for "${env}" (exit code ${String(res.exitCode)})`,
          );
        }
      }
      return handle;
    },
    async stopDatabase(env: string): Promise<void> {
      assertLocalDaemon(binary, baseEnv);
      assertEnvName(env);
      const dbCtrName = databaseContainerName(namespace, env);
      const existing = await inspectRef(dbCtrName);
      if (existing !== undefined) {
        assertOwnership(existing, namespace, env, 'stop database');
        const removed = await runner.run(
          binary,
          ociArgs(binary, ['rm', '-f', existing.containerId]),
          { env: baseEnv },
        );
        if (removed.exitCode !== 0) {
          throw new Error(
            `${binary} failed to remove database container for "${env}" (exit code ${String(removed.exitCode)})`,
          );
        }
      }
      const netName = envNetworkName(namespace, env);
      const netInspect = await runner.run(
        binary,
        ociArgs(binary, ['network', 'inspect', netName]),
        { env: baseEnv },
      );
      if (netInspect.exitCode === 0) {
        const netLabels = parseNetworkLabels(netInspect.stdout);
        if (
          netLabels !== undefined &&
          netLabels[LABEL_MANAGED] === 'true' &&
          netLabels[LABEL_NAMESPACE] === namespace &&
          netLabels[LABEL_ENV] === env
        ) {
          await runner
            .run(binary, ociArgs(binary, ['network', 'rm', netName]), { env: baseEnv })
            .catch(() => undefined);
        }
      }
    },
  };
}

/**
 * Creates a Docker `Runtime` adapter.
 * @param options Optional namespace and process runner overrides.
 * @returns Docker runtime adapter.
 */
export function dockerRuntime(options: OciRuntimeOptions = {}): Runtime {
  return createOciRuntime('docker', options);
}

/**
 * Creates a Podman `Runtime` adapter.
 * @param options Optional namespace and process runner overrides.
 * @returns Podman runtime adapter.
 */
export function podmanRuntime(options: OciRuntimeOptions = {}): Runtime {
  return createOciRuntime('podman', options);
}

/**
 * Creates an `AppConsole` adapter that verifies container ownership labels, enforces local daemon
 * checks, executes `<app> feature:set <name> <on|off>`, and constructs the audit line strictly
 * from validated fields (never echoing raw container stdout/stderr).
 * @param options Binary, clock, namespace, and optional process runner seam.
 * @returns Container-exec `AppConsole` adapter.
 */
export function containerExecAppConsole(options: ContainerExecOptions): AppConsole {
  const runner = options.runner ?? realProcessRunner();
  const namespace = options.namespace ?? DEFAULT_NAMESPACE;
  const baseEnv = options.baseEnv ?? process.env;

  return {
    async setFlag(target: AppConsoleTarget, flag, state) {
      assertLocalDaemon(options.binary, baseEnv);
      assertEnvName(target.env);
      const inspectRes = await runner.run(
        options.binary,
        ociArgs(options.binary, ['inspect', target.containerId]),
        { env: baseEnv },
      );
      if (inspectRes.exitCode !== 0) {
        throw new Error(`target container "${target.containerId}" does not exist`);
      }
      const inspected = parseInspectOutput(inspectRes.stdout);
      if (inspected === undefined || !inspected.running) {
        throw new Error(`target container "${target.containerId}" is not running`);
      }
      assertOwnership(inspected, namespace, target.env, 'exec into');
      const result = await runner.run(
        options.binary,
        ociArgs(options.binary, [
          'exec',
          target.containerId,
          target.app,
          'feature:set',
          flag,
          state,
        ]),
        { env: baseEnv },
      );
      if (result.exitCode !== 0) {
        throw new Error(
          `console command "${target.app} feature:set ${flag} ${state}" failed with exit code ${String(result.exitCode)}`,
        );
      }
      // Build audit strictly from validated fields; raw container stdout never enters audit or events.
      const audit = `${options.clock.now()} env=${target.env} app=${target.app} flag=${flag} state=${state}`;
      return { name: flag, state, audit };
    },
  };
}
