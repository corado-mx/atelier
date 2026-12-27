import { describe, expect, it } from 'vitest';
import { runCli } from '../../src/cli/run.ts';
import { COMMANDS } from '../../src/registry.ts';
import { fakeHarness } from '../src/fakes/support.ts';

const V1_DIGEST = 'clinic@sha256:1111111111111111111111111111111111111111111111111111111111111111';
const V2_DIGEST = 'clinic@sha256:2222222222222222222222222222222222222222222222222222222222222222';

/** Builds a valid release manifest JSON string. */
function manifestJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    app: 'clinic',
    version: '0.1.0',
    image_digest: V1_DIGEST,
    requirements: [{ id: 'CLN-1.1', evidence: ['ev-1'] }],
    secrets: ['DATABASE_URL'],
    flags: ['appointment-reminders'],
    migrations: {
      forward_only: true,
      backward_compatible: true,
      command: ['clinic', 'migrate', '--force'],
    },
    health: '/up',
    ready: '/ready',
    ...overrides,
  });
}

describe('deploy, status, flag, rollback, and reset commands', () => {
  it('deploys a release: migrates, injects secrets without printing them, waits for /up and /ready, and emits deploy.succeeded', async () => {
    const secret = 'postgres://user:SUPER_SECRET_DO_NOT_LEAK@localhost/clinic';
    const harness = fakeHarness({
      files: { '/repo/manifest.json': manifestJson() },
      secrets: { DATABASE_URL: secret },
    });
    harness.probe.respond('/up', [200]);
    harness.probe.respond('/ready', [503, 503, 200]);

    const result = await runCli(
      ['deploy', '--env', 'candidate', '--manifest', 'manifest.json'],
      harness.ctx,
      COMMANDS,
    );
    expect(result.exit, result.stderr).toBe(0);
    expect(result.stdout).toContain('Release clinic@0.1.0');
    expect(result.stdout).toContain('Event deploy.succeeded');
    expect(result.stdout).toContain('/ready ok (200)');

    expect(harness.runtime.tasks).toHaveLength(1);
    expect(harness.runtime.tasks[0]?.spec.command).toEqual(['clinic', 'migrate', '--force']);
    expect(harness.runtime.varsFor('candidate')?.['DATABASE_URL']).toBe(secret);
    expect(harness.probe.history.map((h) => h.path)).toEqual(['/up', '/ready', '/ready', '/ready']);

    const { events } = await harness.events.read('candidate');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      v: 1,
      kind: 'deploy.succeeded',
      env: 'candidate',
      digest: V1_DIGEST,
      requirements: ['CLN-1.1'],
    });

    const serialized = JSON.stringify({
      stdout: result.stdout,
      stderr: result.stderr,
      events,
      state: await harness.state.loadEnv('candidate'),
    });
    expect(serialized).not.toContain(secret);
  });

  it('refuses deploy when manifest omits ready instead of defaulting to health', async () => {
    const manifest = JSON.parse(manifestJson()) as Record<string, unknown>;
    delete manifest['ready'];
    const harness = fakeHarness({
      files: { '/repo/manifest.json': JSON.stringify(manifest) },
      secrets: { DATABASE_URL: 'postgres://local/clinic' },
    });
    const result = await runCli(
      ['deploy', '--env', 'candidate', '--manifest', 'manifest.json', '--json'],
      harness.ctx,
      COMMANDS,
    );
    expect(result.exit).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
      ok: false,
      refusals: [{ code: 'invalid-manifest' }],
    });
    expect(harness.runtime.tasks).toHaveLength(0);
    expect(harness.runtime.started).toHaveLength(0);
    expect((await harness.events.read('candidate')).events).toEqual([]);
  });

  it('fails deploy and writes deploy.failed when /up answers 200 but /ready never succeeds', async () => {
    const harness = fakeHarness({
      files: { '/repo/manifest.json': manifestJson() },
      secrets: { DATABASE_URL: 'postgres://local/clinic' },
    });
    harness.probe.respond('/up', [200]);
    harness.probe.respond('/ready', [503]);

    const result = await runCli(
      ['deploy', '--env', 'candidate', '--manifest', 'manifest.json', '--json'],
      harness.ctx,
      COMMANDS,
    );
    expect(result.exit).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
      ok: false,
      refusals: [{ code: 'probe-failed' }],
      data: {
        environment: { status: 'degraded' },
        deployment: {
          status: 'failed',
          health: { path: '/up', ok: true, status: 200 },
          ready: { path: '/ready', ok: false, status: 503 },
        },
      },
    });
    expect(await harness.runtime.inspectService('candidate')).toBeUndefined();
    const { events } = await harness.events.read('candidate');
    expect(events.map((e) => e.kind)).toEqual(['deploy.failed']);
  });

  it('fails deploy and writes deploy.failed when migrations exit non-zero or time out', async () => {
    const harness = fakeHarness({
      files: { '/repo/manifest.json': manifestJson() },
      secrets: { DATABASE_URL: 'postgres://local/clinic' },
    });
    harness.runtime.setTaskHandler(() => ({ exitCode: 124, timedOut: true }));

    const result = await runCli(
      ['deploy', '--env', 'candidate', '--manifest', 'manifest.json', '--json'],
      harness.ctx,
      COMMANDS,
    );
    expect(result.exit).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
      ok: false,
      refusals: [{ code: 'migration-failed' }],
      data: { event: { kind: 'deploy.failed', payload: { timedOut: true } } },
    });
    expect(harness.runtime.started).toHaveLength(0);
  });

  it('flips a flag through AppConsole, writes an audit line and flag.changed, and rolls back to previous digest', async () => {
    const harness = fakeHarness({
      files: {
        '/repo/v1.json': manifestJson({ version: '0.1.0', image_digest: V1_DIGEST }),
        '/repo/v2.json': manifestJson({
          version: '0.2.0',
          image_digest: V2_DIGEST,
          requirements: [{ id: 'CLN-2.1', evidence: ['ev-2'] }],
        }),
      },
      secrets: { DATABASE_URL: 'postgres://local/clinic' },
    });

    expect(
      (
        await runCli(
          ['deploy', '--env', 'candidate', '--manifest', 'v1.json'],
          harness.ctx,
          COMMANDS,
        )
      ).exit,
    ).toBe(0);
    expect(
      (
        await runCli(
          ['deploy', '--env', 'candidate', '--manifest', 'v2.json'],
          harness.ctx,
          COMMANDS,
        )
      ).exit,
    ).toBe(0);

    const statusRes = await runCli(
      ['status', '--env', 'candidate', '--json'],
      harness.ctx,
      COMMANDS,
    );
    expect(statusRes.exit).toBe(0);
    expect(JSON.parse(statusRes.stdout)).toMatchObject({
      ok: true,
      data: {
        environments: [
          {
            name: 'candidate',
            status: 'healthy',
            active: { release: { version: '0.2.0', digest: V2_DIGEST } },
            previous: { version: '0.1.0', digest: V1_DIGEST },
          },
        ],
      },
    });

    const flagRes = await runCli(
      ['flag', 'set', 'appointment-reminders', 'on', '--env', 'candidate', '--json'],
      harness.ctx,
      COMMANDS,
    );
    expect(flagRes.exit).toBe(0);
    expect(harness.appConsole.calls).toHaveLength(1);
    expect(await harness.state.readAudit('candidate')).toHaveLength(1);
    expect(JSON.parse(flagRes.stdout)).toMatchObject({
      ok: true,
      data: {
        flag: { name: 'appointment-reminders', state: 'on', env: 'candidate' },
        event: {
          v: 1,
          kind: 'flag.changed',
          env: 'candidate',
          digest: V2_DIGEST,
          requirements: ['CLN-2.1'],
        },
      },
    });

    const rollbackRes = await runCli(
      ['rollback', '--env', 'candidate', '--json'],
      harness.ctx,
      COMMANDS,
    );
    expect(rollbackRes.exit).toBe(0);
    expect(JSON.parse(rollbackRes.stdout)).toMatchObject({
      ok: true,
      data: {
        release: { version: '0.1.0', digest: V1_DIGEST },
        rolledBackFrom: V2_DIGEST,
        event: {
          v: 1,
          kind: 'release.rolled_back',
          env: 'candidate',
          digest: V1_DIGEST,
          requirements: ['CLN-1.1'],
        },
      },
    });

    const { events } = await harness.events.read('candidate');
    expect(events.map((e) => e.kind)).toEqual([
      'deploy.succeeded',
      'deploy.succeeded',
      'flag.changed',
      'release.rolled_back',
    ]);

    const secondRollback = await runCli(
      ['rollback', '--env', 'candidate', '--json'],
      harness.ctx,
      COMMANDS,
    );
    expect(secondRollback.exit).toBe(1);
    expect(JSON.parse(secondRollback.stdout)).toMatchObject({
      ok: false,
      refusals: [{ code: 'no-previous-release' }],
    });
  });

  it('refuses rollback when the active release marks its forward-only migration as not backward-compatible', async () => {
    const v3Digest =
      'clinic@sha256:3333333333333333333333333333333333333333333333333333333333333333';
    const harness = fakeHarness({
      files: {
        '/repo/v1.json': manifestJson({ version: '0.1.0', image_digest: V1_DIGEST }),
        '/repo/v2-breaking.json': manifestJson({
          version: '0.2.0',
          image_digest: v3Digest,
          migrations: {
            forward_only: true,
            backward_compatible: false,
            command: ['clinic', 'migrate', '--force'],
          },
        }),
      },
      secrets: { DATABASE_URL: 'postgres://local/clinic' },
    });

    expect(
      (
        await runCli(
          ['deploy', '--env', 'candidate', '--manifest', 'v1.json'],
          harness.ctx,
          COMMANDS,
        )
      ).exit,
    ).toBe(0);
    expect(
      (
        await runCli(
          ['deploy', '--env', 'candidate', '--manifest', 'v2-breaking.json'],
          harness.ctx,
          COMMANDS,
        )
      ).exit,
    ).toBe(0);

    const startsBefore = harness.runtime.started.length;
    const eventsBefore = (await harness.events.read('candidate')).events.length;
    const refused = await runCli(
      ['rollback', '--env', 'candidate', '--json'],
      harness.ctx,
      COMMANDS,
    );
    expect(refused.exit).toBe(1);
    expect(JSON.parse(refused.stdout)).toMatchObject({
      ok: false,
      refusals: [{ code: 'migration-not-backward-compatible' }],
    });
    expect(harness.runtime.started.length).toBe(startsBefore);
    expect((await harness.events.read('candidate')).events.length).toBe(eventsBefore);
  });

  it('honors --dry-run on deploy, flag set, and rollback without mutating state or emitting events', async () => {
    const harness = fakeHarness({
      files: {
        '/repo/v1.json': manifestJson({ version: '0.1.0', image_digest: V1_DIGEST }),
        '/repo/v2.json': manifestJson({ version: '0.2.0', image_digest: V2_DIGEST }),
      },
      secrets: { DATABASE_URL: 'postgres://local/clinic' },
    });

    // 1. deploy --dry-run
    const dryDeploy = await runCli(
      ['deploy', '--env', 'candidate', '--manifest', 'v1.json', '--dry-run', '--json'],
      harness.ctx,
      COMMANDS,
    );
    expect(dryDeploy.exit).toBe(0);
    expect(harness.runtime.tasks).toHaveLength(0);
    expect(harness.runtime.started).toHaveLength(0);
    expect((await harness.events.read('candidate')).events).toEqual([]);
    expect(await harness.state.loadEnv('candidate')).toBeUndefined();

    // Deploy v1 and v2 for real so flag set, rollback, and reset dry-runs have live state.
    expect(
      (
        await runCli(
          ['deploy', '--env', 'candidate', '--manifest', 'v1.json'],
          harness.ctx,
          COMMANDS,
        )
      ).exit,
    ).toBe(0);
    expect(
      (
        await runCli(
          ['deploy', '--env', 'candidate', '--manifest', 'v2.json'],
          harness.ctx,
          COMMANDS,
        )
      ).exit,
    ).toBe(0);
    const eventsBefore = (await harness.events.read('candidate')).events.length;
    const startsBefore = harness.runtime.started.length;
    const tasksBefore = harness.runtime.tasks.length;
    const stateBefore = await harness.state.loadEnv('candidate');

    // 2. flag set --dry-run
    const dryFlag = await runCli(
      ['flag', 'set', 'appointment-reminders', 'on', '--env', 'candidate', '--dry-run', '--json'],
      harness.ctx,
      COMMANDS,
    );
    expect(dryFlag.exit).toBe(0);
    expect(harness.appConsole.calls).toHaveLength(0);
    expect(await harness.state.readAudit('candidate')).toEqual([]);
    expect((await harness.events.read('candidate')).events.length).toBe(eventsBefore);
    expect(await harness.state.loadEnv('candidate')).toEqual(stateBefore);

    // 3. rollback --dry-run
    const dryRollback = await runCli(
      ['rollback', '--env', 'candidate', '--dry-run', '--json'],
      harness.ctx,
      COMMANDS,
    );
    expect(dryRollback.exit).toBe(0);
    expect(harness.runtime.started.length).toBe(startsBefore);
    expect((await harness.events.read('candidate')).events.length).toBe(eventsBefore);
    expect(await harness.state.loadEnv('candidate')).toEqual(stateBefore);

    // 4. reset --dry-run
    const dryReset = await runCli(
      ['reset', '--env', 'candidate', '--dry-run', '--json'],
      harness.ctx,
      COMMANDS,
    );
    expect(dryReset.exit).toBe(0);
    expect(harness.runtime.tasks.length).toBe(tasksBefore);
    expect((await harness.events.read('candidate')).events.length).toBe(eventsBefore);
  });
});
