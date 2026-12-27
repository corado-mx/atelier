// Shared contract suite for the `StateStore` port.

import { describe, expect, it } from 'vitest';
import type { EnvironmentRecord, StateStore } from '../../../src/ports.ts';

/** Subject provided to each `StateStore` contract test. */
export interface StateStoreSubject {
  /** Adapter under test. */
  readonly store: StateStore;
  /** Path to an existing readable file containing `"hello-manifest"`. */
  readonly existingFile: string;
  /** Path to a non-existent file. */
  readonly missingFile: string;
  /** Removes any temporary files created by the test. */
  readonly cleanup: () => Promise<void> | void;
}

const SAMPLE_RECORD: EnvironmentRecord = {
  env: 'candidate',
  active: {
    id: 'dep_0001',
    env: 'candidate',
    release: {
      app: 'clinic',
      version: '0.1.0',
      digest: 'clinic@sha256:1111111111111111111111111111111111111111111111111111111111111111',
      requirements: ['CLN-1.1'],
      secrets: ['DATABASE_URL'],
      flags: ['appointment-reminders'],
      migrations: true,
      migrationsForwardOnly: true,
      migrationsBackwardCompatible: true,
      migrationCommand: ['clinic', 'migrate', '--force'],
      health: '/up',
      ready: '/ready',
      port: 8080,
    },
    status: 'running',
    deployedAt: '2026-12-26T18:00:00.000Z',
    containerId: 'ctr_1',
    url: 'http://127.0.0.1:40001',
    health: { path: '/up', ok: true, status: 200 },
    ready: { path: '/ready', ok: true, status: 200 },
    previousDigest: null,
  },
  history: [],
  migrationBarrier: {
    releaseVersion: '0.2.0',
    digest: 'clinic@sha256:2222222222222222222222222222222222222222222222222222222222222222',
    at: '2026-12-26T18:05:00.000Z',
    reason: 'incompatible schema change',
  },
  flags: [
    {
      name: 'appointment-reminders',
      state: 'on',
      env: 'candidate',
      updatedAt: '2026-12-26T18:01:00.000Z',
      audit:
        '2026-12-26T18:01:00.000Z env=candidate app=clinic flag=appointment-reminders state=on',
    },
  ],
};

/**
 * Runs the shared `StateStore` contract suite against an adapter.
 * @param name Human-readable adapter label.
 * @param make Factory producing a fresh subject.
 */
export function stateStoreContract(
  name: string,
  make: () => Promise<StateStoreSubject> | StateStoreSubject,
): void {
  describe(`StateStore contract: ${name}`, () => {
    /** Runs a test body with guaranteed cleanup. */
    const withSubject = async (
      body: (subject: StateStoreSubject) => Promise<void>,
    ): Promise<void> => {
      const subject = await make();
      try {
        await body(subject);
      } finally {
        await subject.cleanup();
      }
    };

    it('reads existing text files and returns undefined for missing ones', async () => {
      await withSubject(async ({ store, existingFile, missingFile }) => {
        expect(await store.readText(existingFile)).toBe('hello-manifest');
        expect(await store.readText(missingFile)).toBeUndefined();
      });
    });

    it('saves, loads, and lists environment records including migrationBarrier', async () => {
      await withSubject(async ({ store }) => {
        expect(await store.loadEnv('candidate')).toBeUndefined();
        expect(await store.listEnvs()).toEqual([]);

        await store.saveEnv(SAMPLE_RECORD);
        expect(await store.loadEnv('candidate')).toEqual(SAMPLE_RECORD);
        expect(await store.listEnvs()).toEqual(['candidate']);
      });
    });

    it('appends and reads audit lines and rejects invalid environment names', async () => {
      await withSubject(async ({ store }) => {
        expect(await store.readAudit('candidate')).toEqual([]);
        await store.appendAudit('candidate', 'line-1');
        await store.appendAudit('candidate', 'line-2');
        expect(await store.readAudit('candidate')).toEqual(['line-1', 'line-2']);

        await expect(store.loadEnv('../escape')).rejects.toThrow(/invalid environment/i);
        await expect(store.appendAudit('../escape', 'bad')).rejects.toThrow(/invalid environment/i);
        await expect(store.withEnvLock('../escape', () => Promise.resolve())).rejects.toThrow(
          /invalid environment/i,
        );
      });
    });

    it('serializes concurrent mutations per environment with withEnvLock and releases on error', async () => {
      await withSubject(async ({ store }) => {
        const order: string[] = [];
        let releaseFirst!: () => void;
        const gate = new Promise<void>((resolve) => {
          releaseFirst = resolve;
        });

        const first = store.withEnvLock('candidate', async () => {
          order.push('first:start');
          await gate;
          order.push('first:end');
          return 'one';
        });
        await new Promise((resolve) => setTimeout(resolve, 15));
        const second = store.withEnvLock('candidate', () => {
          order.push('second:run');
          return Promise.resolve('two');
        });
        await new Promise((resolve) => setTimeout(resolve, 15));
        expect(order).toEqual(['first:start']);
        releaseFirst();

        const [r1, r2] = await Promise.all([first, second]);
        expect(r1).toBe('one');
        expect(r2).toBe('two');
        expect(order).toEqual(['first:start', 'first:end', 'second:run']);

        await expect(
          store.withEnvLock('candidate', () => Promise.reject(new Error('lock boom'))),
        ).rejects.toThrow('lock boom');
        const afterError = await store.withEnvLock('candidate', () => Promise.resolve('recovered'));
        expect(afterError).toBe('recovered');
      });
    });
  });
}
