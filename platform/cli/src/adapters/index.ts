// Composition helpers assembling the real ports for `atelier-platform` (`ap`).

import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { Clock, Ports } from '../ports.ts';
import { fileEventSink } from './event-sink.ts';
import {
  containerExecAppConsole,
  dockerRuntime,
  podmanRuntime,
  type OciBinary,
} from './oci-runtime.ts';
import { fetchHttpProbe } from './probe.ts';
import { bwsSecretsProvider } from './secrets.ts';
import { fileStateStore } from './state.ts';

/** Options for wiring the real platform ports. */
export interface RealPortsOptions {
  /** Container runtime binary (`docker` or `podman`). Defaults to `ATELIER_PLATFORM_RUNTIME` or `docker`. */
  readonly runtime?: OciBinary;
  /** Container label/name namespace (defaults to `atelier-platform`). */
  readonly namespace?: string;
  /** Probe timeout in milliseconds (defaults to 15000). */
  readonly probeTimeoutMs?: number;
  /** One-shot task timeout in milliseconds (defaults to 120000). */
  readonly taskTimeoutMs?: number;
  /** Test-only opt-out permitting mutable image tags instead of `name@sha256:<64 hex>`. */
  readonly allowMutableImageRefs?: boolean;
}

/**
 * Creates a system clock backed by `Date` and `crypto.randomUUID`.
 * @returns The real clock.
 */
function systemClock(): Clock {
  return {
    now: () => new Date().toISOString(),
    nextId: (prefix) => `${prefix}_${randomUUID().replaceAll('-', '').slice(0, 12)}`,
  };
}

/**
 * Picks the container runtime binary from explicit options or `ATELIER_PLATFORM_RUNTIME`.
 * @param explicit Optional override.
 * @returns Selected OCI binary (`docker` or `podman`).
 */
function selectBinary(explicit?: OciBinary): OciBinary {
  if (explicit !== undefined) return explicit;
  const fromEnv = process.env['ATELIER_PLATFORM_RUNTIME'];
  if (fromEnv === 'podman') return 'podman';
  return 'docker';
}

/**
 * Builds the real platform ports rooted in `cwd`.
 * @param cwd Working directory where `platform/events/` and `platform/state/` live.
 * @param options Optional runtime, namespace, and timeout overrides.
 * @returns Wired `Ports`.
 */
export function realPorts(cwd: string, options: RealPortsOptions = {}): Ports {
  const binary = selectBinary(options.runtime);
  const clock = systemClock();
  const runtimeOptions = options.namespace === undefined ? {} : { namespace: options.namespace };
  const runtime =
    binary === 'podman' ? podmanRuntime(runtimeOptions) : dockerRuntime(runtimeOptions);
  const consoleOptions =
    options.namespace === undefined
      ? { binary, clock }
      : { binary, clock, namespace: options.namespace };
  const platformDir = join(cwd, 'platform');
  return {
    runtime,
    appConsole: containerExecAppConsole(consoleOptions),
    events: fileEventSink(join(platformDir, 'events')),
    secrets: bwsSecretsProvider(),
    probe: fetchHttpProbe(),
    state: fileStateStore(platformDir),
    clock,
    probeTimeoutMs: options.probeTimeoutMs ?? 15_000,
    taskTimeoutMs: options.taskTimeoutMs ?? 120_000,
    ...(options.allowMutableImageRefs === true ? { allowMutableImageRefs: true } : {}),
  };
}
