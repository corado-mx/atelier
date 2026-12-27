import { describe, expect, it } from 'vitest';
import { releaseFromManifest } from '../../src/domain.ts';
import { parseReleaseManifest } from '../../src/manifest.ts';

const DIGEST = 'clinic@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

describe('parseReleaseManifest', () => {
  it('parses a complete manifest with immutable digest, explicit ready, and fail-closed migrations', () => {
    const raw = JSON.stringify({
      app: 'clinic',
      version: '0.1.0',
      image_digest: DIGEST,
      requirements: [{ id: 'CLN-1.1', evidence: ['ev-1'] }, 'CLN-1.2'],
      secrets: ['DATABASE_URL', 'SENTRY_DSN'],
      flags: ['appointment-reminders'],
      migrations: {
        forward_only: true,
        backward_compatible: true,
        command: ['clinic', 'migrate', '--force'],
      },
      health: '/up',
      ready: '/ready',
    });
    const result = parseReleaseManifest(raw);
    expect(result.refusals).toEqual([]);
    expect(result.manifest).toEqual({
      app: 'clinic',
      version: '0.1.0',
      image_digest: DIGEST,
      requirements: [
        { id: 'CLN-1.1', evidence: ['ev-1'] },
        { id: 'CLN-1.2', evidence: [] },
      ],
      secrets: ['DATABASE_URL', 'SENTRY_DSN'],
      flags: ['appointment-reminders'],
      migrations: true,
      migrationsForwardOnly: true,
      migrationsBackwardCompatible: true,
      migrationCommand: ['clinic', 'migrate', '--force'],
      health: '/up',
      ready: '/ready',
      port: 8080,
    });
    if (result.manifest === null) throw new Error('expected manifest');
    expect(releaseFromManifest(result.manifest).requirements).toEqual(['CLN-1.1', 'CLN-1.2']);
  });

  it('accepts migrations: false and allows mutable tags only with explicit test opt-out', () => {
    const raw = JSON.stringify({
      app: 'clinic',
      version: '0.1.0',
      image_digest: 'clinic:0.1.0',
      requirements: ['CLN-1.1'],
      secrets: [],
      flags: [],
      migrations: false,
      health: '/up',
      ready: '/ready',
    });
    expect(parseReleaseManifest(raw).manifest).toBeNull();

    const optedOut = parseReleaseManifest(raw, { allowMutableImageRefs: true });
    expect(optedOut.refusals).toEqual([]);
    expect(optedOut.manifest?.migrations).toBe(false);
    expect(optedOut.manifest?.migrationCommand).toEqual([]);
  });

  it('requires ready and rejects bare migrations: true, forward_only: false, missing backward_compatible, or missing command', () => {
    const base = {
      app: 'clinic',
      version: '0.2.0',
      image_digest: DIGEST,
      requirements: ['CLN-2.1'],
      secrets: [],
      flags: [],
      health: '/up',
      ready: '/ready',
    };
    const withoutReady: Record<string, unknown> = { ...base, migrations: false };
    delete withoutReady['ready'];
    expect(parseReleaseManifest(JSON.stringify(withoutReady)).manifest).toBeNull();

    expect(parseReleaseManifest(JSON.stringify({ ...base, migrations: true })).manifest).toBeNull();
    expect(
      parseReleaseManifest(
        JSON.stringify({
          ...base,
          migrations: {
            forward_only: false,
            backward_compatible: true,
            command: ['clinic', 'migrate', '--force'],
          },
        }),
      ).manifest,
    ).toBeNull();
    expect(
      parseReleaseManifest(
        JSON.stringify({
          ...base,
          migrations: { forward_only: true, command: ['clinic', 'migrate', '--force'] },
        }),
      ).manifest,
    ).toBeNull();
    expect(
      parseReleaseManifest(
        JSON.stringify({
          ...base,
          migrations: { forward_only: true, backward_compatible: false },
        }),
      ).manifest,
    ).toBeNull();
  });

  it('collects every validation refusal at once including reserved secret names', () => {
    const raw = JSON.stringify({
      app: 'Bad App!',
      version: '',
      image_digest: 'clinic:latest',
      requirements: [{ id: '' }, 42],
      secrets: ['lowercase_secret', 'PATH', 'LD_PRELOAD', 'DOCKER_HOST', 'ATELIER_ENV'],
      flags: ['INVALID FLAG'],
      migrations: 'yes',
      health: 'up',
      ready: 'ready',
      port: 99_999,
    });
    const result = parseReleaseManifest(raw);
    expect(result.manifest).toBeNull();
    expect(result.refusals.length).toBeGreaterThanOrEqual(13);
    expect(result.refusals.every((r) => r.code === 'invalid-manifest')).toBe(true);
  });

  it('rejects non-JSON and non-object inputs', () => {
    expect(parseReleaseManifest('{not json').manifest).toBeNull();
    expect(parseReleaseManifest('[]').manifest).toBeNull();
  });
});
