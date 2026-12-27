// Shared contract suite for the `Runtime` port. Verifies one-shot tasks, zero-downtime staging
// and promotion (preserving the active container if a staged container is removed), inspection,
// listing, stopping, and invalid environment rejection.

import { describe, expect, it } from 'vitest';
import type { Runtime } from '../../../src/ports.ts';

/** Subject provided to each `Runtime` contract test. */
export interface RuntimeSubject {
  /** The runtime adapter under test. */
  readonly runtime: Runtime;
  /** Container image reference usable for tasks and services. */
  readonly image: string;
  /** Command that succeeds inside `runTask`. */
  readonly okTaskCommand: readonly string[];
  /** Command that exits non-zero inside `runTask`. */
  readonly failTaskCommand: readonly string[];
  /** Removes any containers created by the test. */
  readonly cleanup: () => Promise<void>;
}

/**
 * Runs the shared `Runtime` contract suite against an adapter.
 * @param name Human-readable adapter label.
 * @param make Factory producing a fresh isolated subject.
 */
export function runtimeContract(
  name: string,
  make: () => Promise<RuntimeSubject> | RuntimeSubject,
): void {
  describe(`Runtime contract: ${name}`, () => {
    /** Runs a test body with guaranteed cleanup. */
    const withSubject = async (body: (subject: RuntimeSubject) => Promise<void>): Promise<void> => {
      const subject = await make();
      try {
        await body(subject);
      } finally {
        await subject.cleanup();
      }
    };

    it('runs a one-shot task container and reports exit code 0 and non-zero failures', async () => {
      await withSubject(async ({ runtime, image, okTaskCommand, failTaskCommand }) => {
        const ok = await runtime.runTask({
          image,
          command: okTaskCommand,
          vars: { APP_ENV: 'candidate' },
        });
        expect(ok.exitCode).toBe(0);
        expect(ok.timedOut).toBe(false);

        const failed = await runtime.runTask({
          image,
          command: failTaskCommand,
          vars: { APP_ENV: 'candidate', FAIL_MIGRATE: '1' },
        });
        expect(failed.exitCode).not.toBe(0);
      });
    });

    it('stages, promotes, keeps active running when a staged candidate is removed, lists, and stops', async () => {
      await withSubject(async ({ runtime, image }) => {
        expect(await runtime.inspectService('candidate')).toBeUndefined();
        expect(await runtime.listServices()).toEqual([]);

        const stagedFirst = await runtime.stageService({
          env: 'candidate',
          app: 'clinic',
          version: '0.1.0',
          image,
          port: 8080,
          vars: { APP_ENV: 'candidate', PORT: '8080' },
        });
        expect(stagedFirst.containerId).not.toBe('');
        expect(stagedFirst.running).toBe(true);
        expect(stagedFirst.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

        const first = await runtime.promoteService('candidate', stagedFirst.containerId);
        expect(first.env).toBe('candidate');
        expect(first.app).toBe('clinic');
        expect(first.image).toBe(image);
        expect(first.imageId).not.toBe('');
        expect(first.running).toBe(true);

        // Stage a replacement and discard it: the active container must stay running undisturbed.
        const discarded = await runtime.stageService({
          env: 'candidate',
          app: 'clinic',
          version: '0.2.0-bad',
          image,
          port: 8080,
          vars: { APP_ENV: 'candidate', PORT: '8080' },
        });
        await runtime.removeContainer(discarded.containerId, 'candidate');
        const stillFirst = await runtime.inspectService('candidate');
        expect(stillFirst?.containerId).toBe(first.containerId);
        expect(stillFirst?.running).toBe(true);

        // Stage and promote a second environment, then list sorted.
        const stagedStaging = await runtime.stageService({
          env: 'staging',
          app: 'clinic',
          version: '0.1.0',
          image,
          port: 8080,
          vars: { APP_ENV: 'staging', PORT: '8080' },
        });
        const second = await runtime.promoteService('staging', stagedStaging.containerId);
        expect((await runtime.listServices()).map((s) => s.env)).toEqual(['candidate', 'staging']);

        // Stage and promote replacement on candidate.
        const stagedV2 = await runtime.stageService({
          env: 'candidate',
          app: 'clinic',
          version: '0.2.0',
          image,
          port: 8080,
          vars: { APP_ENV: 'candidate', PORT: '8080' },
        });
        const promotedV2 = await runtime.promoteService('candidate', stagedV2.containerId);
        expect(promotedV2.containerId).not.toBe(first.containerId);
        expect((await runtime.inspectService('candidate'))?.containerId).toBe(
          promotedV2.containerId,
        );

        await runtime.stopService('candidate');
        expect(await runtime.inspectService('candidate')).toBeUndefined();
        await expect(runtime.stopService('candidate')).resolves.toBeUndefined();

        await runtime.stopService(second.env);
        expect(await runtime.listServices()).toEqual([]);
      });
    });

    it('rejects invalid environment names', async () => {
      await withSubject(async ({ runtime, image }) => {
        await expect(
          runtime.stageService({
            env: '../escape',
            app: 'clinic',
            version: '0.1.0',
            image,
            port: 8080,
            vars: {},
          }),
        ).rejects.toThrow(/invalid environment/i);
        await expect(runtime.inspectService('../escape')).rejects.toThrow(/invalid environment/i);
        await expect(runtime.stopService('../escape')).rejects.toThrow(/invalid environment/i);
        await expect(runtime.ensureDatabase('../escape')).rejects.toThrow(/invalid environment/i);
        await expect(runtime.resetDatabase('../escape')).rejects.toThrow(/invalid environment/i);
        await expect(runtime.stopDatabase('../escape')).rejects.toThrow(/invalid environment/i);
      });
    });

    it('provisions, resets at the Postgres level, and stops a managed candidate database', async () => {
      await withSubject(async ({ runtime }) => {
        const db1 = await runtime.ensureDatabase('candidate');
        expect(db1.containerId).not.toBe('');
        expect(db1.network).not.toBe('');
        expect(db1.database).toBe('atelier_candidate');
        expect(db1.url).toMatch(/^postgres:\/\/postgres@[^/]+:5432\/atelier_candidate$/);

        const db2 = await runtime.ensureDatabase('candidate');
        expect(db2.containerId).toBe(db1.containerId);

        const afterReset = await runtime.resetDatabase('candidate');
        expect(afterReset.containerId).toBe(db1.containerId);
        expect(afterReset.database).toBe('atelier_candidate');

        // Database container must not appear as an application service in listServices().
        expect(await runtime.listServices()).toEqual([]);

        await runtime.stopDatabase('candidate');
        await expect(runtime.stopDatabase('candidate')).resolves.toBeUndefined();
      });
    });
  });
}
