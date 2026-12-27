// Shared contract suite for the `HttpProbe` port.

import { describe, expect, it } from 'vitest';
import type { HttpProbe } from '../../../src/ports.ts';

/** Subject provided to each `HttpProbe` contract test. */
export interface HttpProbeSubject {
  /** Adapter under test. */
  readonly probe: HttpProbe;
  /** Base URL serving `/ok` (200), `/flaky` (503 then 200), and `/redirect` (302 -> `/ok`). */
  readonly baseUrl: string;
  /** Releases any server resources. */
  readonly cleanup: () => Promise<void> | void;
}

/**
 * Runs the shared `HttpProbe` contract suite against an adapter.
 * @param name Human-readable adapter label.
 * @param make Factory producing a fresh subject.
 */
export function httpProbeContract(
  name: string,
  make: () => Promise<HttpProbeSubject> | HttpProbeSubject,
): void {
  describe(`HttpProbe contract: ${name}`, () => {
    /** Runs a test body with guaranteed cleanup. */
    const withSubject = async (
      body: (subject: HttpProbeSubject) => Promise<void>,
    ): Promise<void> => {
      const subject = await make();
      try {
        await body(subject);
      } finally {
        await subject.cleanup();
      }
    };

    it('succeeds on HTTP 200 and polls until an endpoint transitions from 503 to 200', async () => {
      await withSubject(async ({ probe, baseUrl }) => {
        const ok = await probe.check(baseUrl, '/ok');
        expect(ok).toEqual({ path: '/ok', ok: true, status: 200 });

        const ready = await probe.waitUntilOk(baseUrl, '/flaky', 2_000);
        expect(ready).toEqual({ path: '/flaky', ok: true, status: 200 });
      });
    });

    it('rejects redirects (3xx) instead of following them', async () => {
      await withSubject(async ({ probe, baseUrl }) => {
        const res = await probe.check(baseUrl, '/redirect');
        expect(res.ok).toBe(false);
        expect(res.status).toBe(302);
      });
    });

    it('refuses hosts outside the loopback allowlist and accepts [::1]', async () => {
      await withSubject(async ({ probe }) => {
        await expect(probe.check('https://example.com', '/up')).rejects.toThrow(
          /refused target "example\.com"/i,
        );
        const ipv6 = await probe.check('http://[::1]:1', '/up');
        expect(ipv6.path).toBe('/up');
      });
    });

    it('rejects protocol-relative // and non-canonical probe paths', async () => {
      await withSubject(async ({ probe, baseUrl }) => {
        await expect(probe.check(baseUrl, '//127.0.0.1:9999/ready')).rejects.toThrow(
          /canonical|origin|path/i,
        );
        await expect(probe.check(baseUrl, 'http://127.0.0.1:9999/ready')).rejects.toThrow(
          /canonical|origin|path/i,
        );
        await expect(probe.check(baseUrl, '/up/../ready')).rejects.toThrow(
          /canonical|origin|path/i,
        );
      });
    });
  });
}
