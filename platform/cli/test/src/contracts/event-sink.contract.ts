// Shared contract suite for the `EventSink` port using independent fixture events (never
// importing production `EVENT_KINDS`). Tests all 7 kinds, schema `v: 1`, nullable `digest` for
// `alert.fired`, environment isolation, tolerant skipping of malformed/unknown lines, and path
// traversal rejection.

import { describe, expect, it } from 'vitest';
import type { PlatformEvent } from '../../../src/domain.ts';
import type { EventSink } from '../../../src/ports.ts';

/** Subject provided to each `EventSink` contract test. */
export interface EventSinkSubject {
  /** Adapter under test. */
  readonly sink: EventSink;
  /** Injects a raw JSONL line directly into an environment stream for tolerant-reader tests. */
  readonly injectRawLine: (env: string, rawLine: string) => Promise<void> | void;
  /** Removes any files created by the test. */
  readonly cleanup: () => Promise<void> | void;
}

const SAMPLE_DIGEST =
  'clinic@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

/** Independent fixture covering all 7 contract event kinds with realistic payloads. */
const ALL_SEVEN_FIXTURES: readonly PlatformEvent[] = [
  {
    v: 1,
    id: 'evt_1',
    kind: 'release.built',
    time: '2026-12-26T18:00:00.000Z',
    env: 'candidate',
    digest: SAMPLE_DIGEST,
    requirements: ['CLN-1.1'],
    payload: { app: 'clinic', version: '0.1.0' },
  },
  {
    v: 1,
    id: 'evt_2',
    kind: 'deploy.succeeded',
    time: '2026-12-26T18:00:01.000Z',
    env: 'candidate',
    digest: SAMPLE_DIGEST,
    requirements: ['CLN-1.1'],
    payload: { app: 'clinic', version: '0.1.0', health: '/up', ready: '/ready' },
  },
  {
    v: 1,
    id: 'evt_3',
    kind: 'deploy.failed',
    time: '2026-12-26T18:00:02.000Z',
    env: 'candidate',
    digest: SAMPLE_DIGEST,
    requirements: ['CLN-1.1'],
    payload: { phase: 'readiness', reason: 'HTTP 503' },
  },
  {
    v: 1,
    id: 'evt_4',
    kind: 'release.promoted',
    time: '2026-12-26T18:00:03.000Z',
    env: 'candidate',
    digest: SAMPLE_DIGEST,
    requirements: ['CLN-1.1', 'CLN-2.1'],
    payload: { fromEnv: 'stack', toEnv: 'candidate' },
  },
  {
    v: 1,
    id: 'evt_5',
    kind: 'release.rolled_back',
    time: '2026-12-26T18:00:04.000Z',
    env: 'candidate',
    digest: SAMPLE_DIGEST,
    requirements: ['CLN-1.1'],
    payload: { fromDigest: 'clinic@sha256:bbbb', toDigest: SAMPLE_DIGEST },
  },
  {
    v: 1,
    id: 'evt_6',
    kind: 'flag.changed',
    time: '2026-12-26T18:00:05.000Z',
    env: 'candidate',
    digest: SAMPLE_DIGEST,
    requirements: ['CLN-1.1'],
    payload: { flag: 'appointment-reminders', state: 'on' },
  },
  {
    v: 1,
    id: 'evt_7',
    kind: 'alert.fired',
    time: '2026-12-26T18:00:06.000Z',
    env: 'candidate',
    digest: null,
    requirements: ['CLN-1.1'],
    payload: { alert: 'high-error-rate', severity: 'critical' },
  },
];

/**
 * Runs the shared `EventSink` contract suite against an adapter.
 * @param name Human-readable adapter label.
 * @param make Factory producing a fresh subject.
 */
export function eventSinkContract(
  name: string,
  make: () => Promise<EventSinkSubject> | EventSinkSubject,
): void {
  describe(`EventSink contract: ${name}`, () => {
    /** Runs a test body with guaranteed cleanup. */
    const withSubject = async (
      body: (subject: EventSinkSubject) => Promise<void>,
    ): Promise<void> => {
      const subject = await make();
      try {
        await body(subject);
      } finally {
        await subject.cleanup();
      }
    };

    it('returns empty streams and environments before any event is appended', async () => {
      await withSubject(async ({ sink }) => {
        expect(await sink.read('candidate')).toEqual({ events: [], warnings: [] });
        expect(await sink.environments()).toEqual([]);
      });
    });

    it('appends and reads back all 7 independent fixture kinds with v=1 and nullable alert digest', async () => {
      await withSubject(async ({ sink }) => {
        for (const event of ALL_SEVEN_FIXTURES) await sink.append(event);

        const result = await sink.read('candidate');
        expect(result.warnings).toEqual([]);
        expect(result.events).toEqual(ALL_SEVEN_FIXTURES);
        expect(await sink.environments()).toEqual(['candidate']);
      });
    });

    it('tolerantly skips malformed and unknown-kind lines with warnings while returning valid events', async () => {
      await withSubject(async ({ sink, injectRawLine }) => {
        const first = ALL_SEVEN_FIXTURES[1];
        const alert = ALL_SEVEN_FIXTURES[6];
        if (first === undefined || alert === undefined) throw new Error('missing fixtures');
        await sink.append(first);
        await injectRawLine('candidate', '{broken json');
        await injectRawLine(
          'candidate',
          JSON.stringify({ ...first, id: 'evt_future', kind: 'canary.paused' }),
        );
        await sink.append(alert);

        const result = await sink.read('candidate');
        expect(result.events).toEqual([first, alert]);
        expect(result.warnings.map((w) => w.code)).toEqual([
          'event-malformed',
          'event-unknown-kind',
        ]);
      });
    });

    it('isolates environments and rejects invalid environment names', async () => {
      await withSubject(async ({ sink }) => {
        const staging: PlatformEvent = {
          v: 1,
          id: 'evt_s1',
          kind: 'deploy.succeeded',
          time: '2026-12-26T18:00:00.000Z',
          env: 'staging',
          digest: SAMPLE_DIGEST,
          requirements: ['CLN-1.1'],
        };
        const candidate: PlatformEvent = {
          v: 1,
          id: 'evt_c1',
          kind: 'flag.changed',
          time: '2026-12-26T18:01:00.000Z',
          env: 'candidate',
          digest: SAMPLE_DIGEST,
          requirements: [],
          payload: { flag: 'appointment-reminders', state: 'on' },
        };
        await sink.append(staging);
        await sink.append(candidate);

        expect(await sink.environments()).toEqual(['candidate', 'staging']);
        expect((await sink.read('staging')).events).toEqual([staging]);
        expect((await sink.read('candidate')).events).toEqual([candidate]);

        await expect(sink.append({ ...candidate, env: '../escape' })).rejects.toThrow(
          /invalid environment/i,
        );
        await expect(sink.read('../escape')).rejects.toThrow(/invalid environment/i);
      });
    });
  });
}
