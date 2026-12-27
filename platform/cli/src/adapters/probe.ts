// HTTP probe adapter over built-in `fetch`, checking `/up` and `/ready` endpoints. Enforces
// loopback allowlist (including IPv6 `[::1]`), rejects redirects, and verifies original origin.

import { isCanonicalEndpointPath, type EndpointCheck } from '../domain.ts';
import type { HttpProbe } from '../ports.ts';
import { assertAllowedTarget } from './allowlist.ts';

/** Default loopback hosts permitted for HTTP probing (`URL.hostname` brackets IPv6 literals). */
const DEFAULT_ALLOWED_HOSTS: readonly string[] = ['127.0.0.1', 'localhost', '[::1]'];

/** Options for the HTTP probe adapter. */
export interface HttpProbeOptions {
  /** Milliseconds between polling attempts (defaults to 150). */
  readonly pollIntervalMs?: number;
  /** Per-request timeout in milliseconds (defaults to 2000). */
  readonly requestTimeoutMs?: number;
  /** Allowlisted target hostnames (defaults to loopback hosts). */
  readonly allowedHosts?: readonly string[];
}

/**
 * Sleeps for the given number of milliseconds.
 * @param ms Duration in milliseconds.
 * @returns Promise resolved after `ms`.
 */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Creates an `HttpProbe` backed by Node's built-in `fetch`.
 * @param options Polling, per-request timeout, and host allowlist options.
 * @returns The `HttpProbe` adapter.
 */
export function fetchHttpProbe(options: HttpProbeOptions = {}): HttpProbe {
  const pollIntervalMs = options.pollIntervalMs ?? 150;
  const requestTimeoutMs = options.requestTimeoutMs ?? 2000;
  const allowedHosts = options.allowedHosts ?? DEFAULT_ALLOWED_HOSTS;

  /** Checks the endpoint once via HTTP GET, rejecting non-canonical paths, redirects, and off-origin responses. */
  const check = async (baseUrl: string, path: string): Promise<EndpointCheck> => {
    if (!isCanonicalEndpointPath(path)) {
      throw new Error(
        `fetchHttpProbe refused non-canonical path "${path}": must start with a single "/" with no scheme, host, or "//"`,
      );
    }
    if (baseUrl === '') return { path, ok: false, status: null };
    const base = new URL(baseUrl);
    if (base.protocol !== 'http:' && base.protocol !== 'https:') {
      throw new Error(`fetchHttpProbe refused unsupported protocol "${base.protocol}"`);
    }
    assertAllowedTarget('fetchHttpProbe', base.hostname, allowedHosts);
    const target = new URL(path, base.origin);
    if (target.origin !== base.origin || target.pathname !== path) {
      throw new Error(`fetchHttpProbe refused off-origin target for path "${path}"`);
    }
    assertAllowedTarget('fetchHttpProbe', target.hostname, allowedHosts);
    try {
      const response = await fetch(target, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(requestTimeoutMs),
      });
      if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
        return { path, ok: false, status: response.status };
      }
      if (response.url !== '' && new URL(response.url).origin !== base.origin) {
        return { path, ok: false, status: null };
      }
      const ok = response.status >= 200 && response.status < 300;
      return { path, ok, status: response.status };
    } catch {
      return { path, ok: false, status: null };
    }
  };

  return {
    check,
    async waitUntilOk(baseUrl, path, timeoutMs) {
      const deadline = Date.now() + timeoutMs;
      let last = await check(baseUrl, path);
      while (!last.ok && Date.now() < deadline) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) break;
        await delay(Math.min(pollIntervalMs, remaining));
        last = await check(baseUrl, path);
      }
      return last;
    },
  };
}
