// Shared contract suite for the `SecretsProvider` port.

import { describe, expect, it } from 'vitest';
import type { SecretsProvider } from '../../../src/ports.ts';

/** Subject provided to each `SecretsProvider` contract test. */
export interface SecretsSubject {
  /** Adapter configured with `DATABASE_URL` available for `candidate` only. */
  readonly provider: SecretsProvider;
  /** Expected resolved value for `DATABASE_URL`. */
  readonly expectedValue: string;
}

/**
 * Runs the shared `SecretsProvider` contract suite against an adapter.
 * @param name Human-readable adapter label.
 * @param make Factory producing a fresh subject.
 */
export function secretsProviderContract(name: string, make: () => SecretsSubject): void {
  describe(`SecretsProvider contract: ${name}`, () => {
    it('returns an empty bundle when no secret names are requested', async () => {
      const { provider } = make();
      expect(await provider.resolve([], 'candidate')).toEqual({
        values: {},
        missing: [],
        source: 'none',
      });
    });

    it('resolves present secrets and reports missing ones for an allowlisted env', async () => {
      const { provider, expectedValue } = make();
      const bundle = await provider.resolve(['DATABASE_URL', 'ABSENT_SECRET'], 'candidate');
      expect(bundle.values).toEqual({ DATABASE_URL: expectedValue });
      expect(bundle.missing).toEqual(['ABSENT_SECRET']);
    });

    it('always denies BWS_ACCESS_TOKEN and refuses environments outside the allowlist', async () => {
      const { provider } = make();
      await expect(provider.resolve(['BWS_ACCESS_TOKEN'], 'candidate')).rejects.toThrow(
        /BWS_ACCESS_TOKEN|denied/i,
      );
      await expect(provider.resolve(['DATABASE_URL'], 'production')).rejects.toThrow(
        /refused target "production"/i,
      );
    });
  });
}
