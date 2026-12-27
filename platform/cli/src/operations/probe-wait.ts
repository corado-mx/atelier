// Shared liveness (`/up`) and readiness (`/ready`) waiting logic for deploy and rollback.

import type { EndpointCheck, Release } from '../domain.ts';
import type { HttpProbe } from '../ports.ts';

/** Combined result of waiting for liveness and readiness probes. */
export interface ReadinessWaitResult {
  /** True only when both liveness and readiness returned HTTP 2xx. */
  readonly ok: boolean;
  /** Result of the liveness (`health`) check. */
  readonly health: EndpointCheck;
  /** Result of the readiness (`ready`) check. */
  readonly ready: EndpointCheck;
  /** Which phase failed when `ok` is false. */
  readonly failedPhase?: 'health' | 'readiness';
  /** Human-readable failure reason when `ok` is false. */
  readonly reason?: string;
}

/**
 * Formats a concise reason for an unsuccessful endpoint check.
 * @param label Probe label (`health` or `readiness`).
 * @param check Final endpoint check.
 * @returns Human-readable failure message.
 */
function formatFailure(label: string, check: EndpointCheck): string {
  const status = check.status === null ? 'unreachable' : `HTTP ${String(check.status)}`;
  return `${label} probe ${check.path} failed (${status})`;
}

/**
 * Waits for a release's distinct canonical `health` and `ready` endpoints to return 2xx.
 * @param probe HTTP probe port.
 * @param url Service base URL.
 * @param release Release declaring distinct `health` and `ready` paths.
 * @param timeoutMs Timeout per probe in milliseconds.
 * @returns Combined probe result.
 */
export async function waitForReady(
  probe: HttpProbe,
  url: string,
  release: Release,
  timeoutMs: number,
): Promise<ReadinessWaitResult> {
  if (release.ready === release.health) {
    const failed: EndpointCheck = { path: release.ready, ok: false, status: null };
    return {
      ok: false,
      health: { path: release.health, ok: false, status: null },
      ready: failed,
      failedPhase: 'readiness',
      reason: 'ready path must be distinct from health path',
    };
  }
  const health = await probe.waitUntilOk(url, release.health, timeoutMs);
  if (!health.ok) {
    return {
      ok: false,
      health,
      ready: { path: release.ready, ok: false, status: null },
      failedPhase: 'health',
      reason: formatFailure('health', health),
    };
  }
  const ready = await probe.waitUntilOk(url, release.ready, timeoutMs);
  if (!ready.ok) {
    return {
      ok: false,
      health,
      ready,
      failedPhase: 'readiness',
      reason: formatFailure('readiness', ready),
    };
  }
  return { ok: true, health, ready };
}
