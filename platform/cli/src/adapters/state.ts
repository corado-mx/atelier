// File-backed `StateStore` persisting non-secret environment deployment state, migration barriers,
// history, and feature flag audit lines under `<platformDir>/state/` and `<platformDir>/audit/`.

import { randomUUID } from 'node:crypto';
import {
  appendFile,
  mkdir,
  open,
  readdir,
  readFile,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import {
  isFlagState,
  isValidEnvName,
  type Deployment,
  type DeploymentStatus,
  type EndpointCheck,
  type Flag,
  type MigrationBarrier,
  type Release,
} from '../domain.ts';
import { isObject, readBoolean, readNumber, readString, readStringArray } from '../json.ts';
import type { EnvironmentRecord, StateStore } from '../ports.ts';

/**
 * Checks whether an error indicates a missing file or folder.
 * @param error Thrown error.
 * @returns True for `ENOENT`.
 */
function isMissing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

/**
 * Validates an environment name before forming a file path.
 * @param env Environment name.
 * @throws {Error} When invalid.
 */
function assertEnvName(env: string): void {
  if (!isValidEnvName(env)) throw new Error(`invalid environment name "${env}"`);
}

/**
 * Tells whether a string is a valid `DeploymentStatus`.
 * @param value Candidate string.
 * @returns True for `running`, `failed`, or `rolled_back`.
 */
function isDeploymentStatus(value: string): value is DeploymentStatus {
  return value === 'running' || value === 'failed' || value === 'rolled_back';
}

/**
 * Parses a saved `Release` object safely without type assertions. Fails closed: a stored release
 * with `migrations: true` and missing `migrationsBackwardCompatible` defaults to `false`.
 * @param raw Raw JSON value.
 * @returns Parsed `Release`, or undefined if malformed.
 */
function parseRelease(raw: unknown): Release | undefined {
  if (!isObject(raw)) return undefined;
  const app = readString(raw, 'app');
  const version = readString(raw, 'version');
  const digest = readString(raw, 'digest');
  const requirements = readStringArray(raw, 'requirements');
  const secrets = readStringArray(raw, 'secrets');
  const flags = readStringArray(raw, 'flags');
  const migrations = readBoolean(raw, 'migrations');
  const migrationsForwardOnly = readBoolean(raw, 'migrationsForwardOnly') ?? true;
  // Fail closed: if migrations ran and backward compatibility was not explicitly recorded, assume false.
  const migrationsBackwardCompatible =
    readBoolean(raw, 'migrationsBackwardCompatible') ?? !migrations;
  const migrationCommand = readStringArray(raw, 'migrationCommand') ?? [];
  const health = readString(raw, 'health');
  const ready = readString(raw, 'ready');
  const port = readNumber(raw, 'port');
  if (
    app === undefined ||
    version === undefined ||
    digest === undefined ||
    requirements === undefined ||
    secrets === undefined ||
    flags === undefined ||
    migrations === undefined ||
    health === undefined ||
    ready === undefined ||
    port === undefined
  ) {
    return undefined;
  }
  return {
    app,
    version,
    digest,
    requirements,
    secrets,
    flags,
    migrations,
    migrationsForwardOnly,
    migrationsBackwardCompatible,
    migrationCommand,
    health,
    ready,
    port,
  };
}

/**
 * Parses a saved `MigrationBarrier` object.
 * @param raw Raw JSON value.
 * @returns Parsed barrier, or undefined if malformed.
 */
function parseMigrationBarrier(raw: unknown): MigrationBarrier | undefined {
  if (!isObject(raw)) return undefined;
  const releaseVersion = readString(raw, 'releaseVersion');
  const digest = readString(raw, 'digest');
  const at = readString(raw, 'at');
  const reason = readString(raw, 'reason');
  if (
    releaseVersion === undefined ||
    digest === undefined ||
    at === undefined ||
    reason === undefined
  ) {
    return undefined;
  }
  return { releaseVersion, digest, at, reason };
}

/**
 * Parses a saved `EndpointCheck` object.
 * @param raw Raw JSON value.
 * @returns Parsed check, or undefined if malformed.
 */
function parseEndpointCheck(raw: unknown): EndpointCheck | undefined {
  if (!isObject(raw)) return undefined;
  const path = readString(raw, 'path');
  const ok = readBoolean(raw, 'ok');
  const statusRaw = raw['status'];
  const status = statusRaw === null ? null : typeof statusRaw === 'number' ? statusRaw : undefined;
  if (path === undefined || ok === undefined || status === undefined) return undefined;
  return { path, ok, status };
}

/**
 * Parses a saved `Deployment` object.
 * @param raw Raw JSON value.
 * @returns Parsed deployment, or undefined if malformed.
 */
function parseDeployment(raw: unknown): Deployment | undefined {
  if (!isObject(raw)) return undefined;
  const id = readString(raw, 'id');
  const env = readString(raw, 'env');
  const release = parseRelease(raw['release']);
  const status = readString(raw, 'status');
  const deployedAt = readString(raw, 'deployedAt');
  const containerId = readString(raw, 'containerId');
  const url = readString(raw, 'url');
  const health = parseEndpointCheck(raw['health']);
  const ready = parseEndpointCheck(raw['ready']);
  const previousRaw = raw['previousDigest'];
  const previousDigest =
    previousRaw === null ? null : typeof previousRaw === 'string' ? previousRaw : undefined;
  const error = readString(raw, 'error');
  if (
    id === undefined ||
    env === undefined ||
    release === undefined ||
    status === undefined ||
    !isDeploymentStatus(status) ||
    deployedAt === undefined ||
    containerId === undefined ||
    url === undefined ||
    health === undefined ||
    ready === undefined ||
    previousDigest === undefined
  ) {
    return undefined;
  }
  return error === undefined
    ? { id, env, release, status, deployedAt, containerId, url, health, ready, previousDigest }
    : {
        id,
        env,
        release,
        status,
        deployedAt,
        containerId,
        url,
        health,
        ready,
        previousDigest,
        error,
      };
}

/**
 * Parses a saved `Flag` object.
 * @param raw Raw JSON value.
 * @returns Parsed flag, or undefined if malformed.
 */
function parseFlag(raw: unknown): Flag | undefined {
  if (!isObject(raw)) return undefined;
  const name = readString(raw, 'name');
  const state = readString(raw, 'state');
  const env = readString(raw, 'env');
  const updatedAt = readString(raw, 'updatedAt');
  const audit = readString(raw, 'audit');
  if (
    name === undefined ||
    state === undefined ||
    !isFlagState(state) ||
    env === undefined ||
    updatedAt === undefined
  ) {
    return undefined;
  }
  return audit === undefined
    ? { name, state, env, updatedAt }
    : { name, state, env, updatedAt, audit };
}

/**
 * Parses a saved `EnvironmentRecord` from JSON text.
 * @param raw JSON string.
 * @param file Path for error messages.
 * @returns Validated `EnvironmentRecord`.
 * @throws {Error} When the state file is corrupted.
 */
function parseRecord(raw: string, file: string): EnvironmentRecord {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`invalid state JSON in ${file}: ${detail}`, { cause: error });
  }
  if (!isObject(parsed)) throw new Error(`state file ${file} must contain a JSON object`);
  const env = readString(parsed, 'env');
  if (env === undefined || !isValidEnvName(env)) {
    throw new Error(`state file ${file} has invalid env`);
  }
  const activeRaw = parsed['active'];
  const active = activeRaw === null ? null : parseDeployment(activeRaw);
  if (active === undefined) throw new Error(`state file ${file} has invalid active deployment`);
  const historyRaw = parsed['history'];
  if (!Array.isArray(historyRaw)) throw new Error(`state file ${file} has invalid history`);
  const history: Release[] = [];
  for (const item of historyRaw) {
    const rel = parseRelease(item);
    if (rel === undefined) throw new Error(`state file ${file} has invalid history release`);
    history.push(rel);
  }
  const barrierRaw = parsed['migrationBarrier'];
  const migrationBarrier =
    barrierRaw === undefined || barrierRaw === null ? null : parseMigrationBarrier(barrierRaw);
  if (migrationBarrier === undefined) {
    throw new Error(`state file ${file} has invalid migrationBarrier`);
  }
  const flagsRaw = parsed['flags'];
  if (!Array.isArray(flagsRaw)) throw new Error(`state file ${file} has invalid flags`);
  const flags: Flag[] = [];
  for (const item of flagsRaw) {
    const flag = parseFlag(item);
    if (flag === undefined) throw new Error(`state file ${file} has invalid flag`);
    flags.push(flag);
  }
  return { env, active, history, migrationBarrier, flags };
}

/**
 * Checks whether an error indicates an already-existing file (`EEXIST`).
 * @param error Thrown error.
 * @returns True for `EEXIST`.
 */
function isExists(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'EEXIST';
}

/**
 * Checks whether a process ID is known to be dead (`ESRCH`). `EPERM` means the process is alive.
 * @param pid Process identifier.
 * @returns True only when `process.kill(pid, 0)` reports `ESRCH` or `pid` is non-positive.
 */
function isPidDead(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return true;
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ESRCH';
  }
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

/** Options controlling per-environment lockfile behavior. */
interface FileStateStoreOptions {
  /** Maximum milliseconds to wait for an active lock (defaults to 30000). */
  readonly lockTimeoutMs?: number;
  /** Age in milliseconds after which a lockfile is considered stale (defaults to 300000). */
  readonly staleLockMs?: number;
  /** Milliseconds between lock acquisition retries (defaults to 25). */
  readonly lockPollMs?: number;
}

/**
 * Inspects an existing lockfile and removes it if its owning process is dead or its age exceeds
 * `staleLockMs`.
 * @param lockFile Absolute path to `<env>.lock`.
 * @param staleLockMs Maximum age before a lock is considered stale.
 * @returns True if a stale lock was removed.
 */
async function reclaimStaleLock(lockFile: string, staleLockMs: number): Promise<boolean> {
  let raw: string;
  try {
    raw = await readFile(lockFile, 'utf8');
  } catch (error) {
    if (isMissing(error)) return true;
    return false;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // Allow brief grace window in case another process just created the file and is writing it.
    try {
      const info = await stat(lockFile);
      if (Date.now() - info.mtimeMs < Math.min(1000, staleLockMs)) return false;
    } catch (error) {
      if (isMissing(error)) return true;
      return false;
    }
    await unlink(lockFile).catch(() => undefined);
    return true;
  }
  if (!isObject(parsed)) {
    await unlink(lockFile).catch(() => undefined);
    return true;
  }
  const pid = readNumber(parsed, 'pid');
  const createdAt = readNumber(parsed, 'createdAt');
  const expired = createdAt === undefined || Date.now() - createdAt > staleLockMs;
  const dead = pid === undefined || isPidDead(pid);
  if (dead || expired) {
    await unlink(lockFile).catch(() => undefined);
    return true;
  }
  return false;
}

/**
 * Creates a file-backed `StateStore` rooted at `platformDir`.
 * @param platformDir Directory holding `state/` and `audit/`.
 * @param options Optional lockfile timing overrides.
 * @returns The `StateStore` adapter.
 */
export function fileStateStore(
  platformDir: string,
  options: FileStateStoreOptions = {},
): StateStore {
  const stateDir = join(platformDir, 'state');
  const auditDir = join(platformDir, 'audit');
  const lockTimeoutMs = options.lockTimeoutMs ?? 30_000;
  const staleLockMs = options.staleLockMs ?? 300_000;
  const lockPollMs = options.lockPollMs ?? 25;

  return {
    async readText(path) {
      try {
        return await readFile(path, 'utf8');
      } catch (error) {
        if (isMissing(error)) return undefined;
        throw error;
      }
    },
    async loadEnv(env) {
      assertEnvName(env);
      const file = join(stateDir, `${env}.json`);
      let raw: string;
      try {
        raw = await readFile(file, 'utf8');
      } catch (error) {
        if (isMissing(error)) return undefined;
        throw error;
      }
      return parseRecord(raw, file);
    },
    async saveEnv(record) {
      assertEnvName(record.env);
      await mkdir(stateDir, { recursive: true });
      const file = join(stateDir, `${record.env}.json`);
      await writeFile(file, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
    },
    async listEnvs() {
      let entries: string[];
      try {
        entries = await readdir(stateDir);
      } catch (error) {
        if (isMissing(error)) return [];
        throw error;
      }
      return entries
        .filter((name) => name.endsWith('.json'))
        .map((name) => name.slice(0, -'.json'.length))
        .filter((env) => isValidEnvName(env))
        .sort();
    },
    async appendAudit(env, line) {
      assertEnvName(env);
      await mkdir(auditDir, { recursive: true });
      const file = join(auditDir, `${env}.log`);
      await appendFile(file, `${line}\n`, 'utf8');
    },
    async readAudit(env) {
      assertEnvName(env);
      const file = join(auditDir, `${env}.log`);
      let raw: string;
      try {
        raw = await readFile(file, 'utf8');
      } catch (error) {
        if (isMissing(error)) return [];
        throw error;
      }
      return raw
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== '');
    },
    async withEnvLock(env, fn) {
      assertEnvName(env);
      await mkdir(stateDir, { recursive: true });
      const lockFile = join(stateDir, `${env}.lock`);
      const token = randomUUID();
      const deadline = Date.now() + lockTimeoutMs;
      let acquired = false;
      while (!acquired) {
        try {
          const handle = await open(lockFile, 'wx');
          try {
            await handle.writeFile(
              `${JSON.stringify({ pid: process.pid, token, createdAt: Date.now() })}\n`,
              'utf8',
            );
          } finally {
            await handle.close();
          }
          acquired = true;
        } catch (error) {
          if (!isExists(error)) throw error;
          const reclaimed = await reclaimStaleLock(lockFile, staleLockMs);
          if (reclaimed) continue;
          if (Date.now() >= deadline) {
            throw new Error(`timed out waiting for environment lock for "${env}"`, {
              cause: error,
            });
          }
          await sleep(lockPollMs);
        }
      }
      try {
        return await fn();
      } finally {
        try {
          const raw = await readFile(lockFile, 'utf8');
          const parsed: unknown = JSON.parse(raw);
          if (isObject(parsed) && readString(parsed, 'token') === token) {
            await unlink(lockFile);
          }
        } catch {
          // Lockfile was already removed or replaced; leave it untouched.
        }
      }
    },
  };
}
