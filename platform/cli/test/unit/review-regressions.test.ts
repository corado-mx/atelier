// Red-first regression tests for every COR-141 council review finding.

import { createServer } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fileEventSink } from '../../src/adapters/event-sink.ts';
import {
  containerExecAppConsole,
  dockerRuntime,
  podmanRuntime,
} from '../../src/adapters/oci-runtime.ts';
import { fetchHttpProbe } from '../../src/adapters/probe.ts';
import type { ProcessRunner } from '../../src/adapters/process.ts';
import { bwsSecretsProvider } from '../../src/adapters/secrets.ts';
import { fileStateStore } from '../../src/adapters/state.ts';
import { internalFailure, runCli } from '../../src/cli/run.ts';
import { parseReleaseManifest } from '../../src/manifest.ts';
import { COMMANDS } from '../../src/registry.ts';
import { ociSimulator } from '../src/fakes/oci-daemon.ts';
import { fakeClock, fakeHarness } from '../src/fakes/support.ts';

const DIGEST_V1 = 'clinic@sha256:1111111111111111111111111111111111111111111111111111111111111111';
const DIGEST_V2 = 'clinic@sha256:2222222222222222222222222222222222222222222222222222222222222222';
const DIGEST_V3 = 'clinic@sha256:3333333333333333333333333333333333333333333333333333333333333333';

function validManifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    app: 'clinic',
    version: '0.1.0',
    image_digest: DIGEST_V1,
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
  };
}

describe('COR-141 council review regressions', () => {
  it('1. rejects a manifest that omits ready instead of defaulting to health', async () => {
    const manifest = validManifest();
    delete manifest['ready'];
    const parsed = parseReleaseManifest(JSON.stringify(manifest));
    expect(parsed.manifest).toBeNull();
    expect(parsed.refusals.some((r) => r.message.includes('ready'))).toBe(true);

    const harness = fakeHarness({
      files: { '/repo/manifest.json': JSON.stringify(manifest) },
      secrets: { DATABASE_URL: 'postgres://local/clinic' },
    });
    const res = await runCli(
      ['deploy', '--env', 'candidate', '--manifest', 'manifest.json', '--json'],
      harness.ctx,
      COMMANDS,
    );
    expect(res.exit).toBe(1);
    expect(harness.runtime.tasks).toHaveLength(0);
    expect(harness.runtime.started).toHaveLength(0);
  });

  it('2a. persists the migration barrier when an incompatible migration succeeds and readiness fails, blocking rollback to v1', async () => {
    const harness = fakeHarness({
      files: {
        '/repo/v1.json': JSON.stringify(
          validManifest({ version: '0.1.0', image_digest: DIGEST_V1 }),
        ),
        '/repo/v2.json': JSON.stringify(
          validManifest({ version: '0.2.0', image_digest: DIGEST_V2 }),
        ),
        '/repo/v3.json': JSON.stringify(
          validManifest({
            version: '0.3.0',
            image_digest: DIGEST_V3,
            migrations: {
              forward_only: true,
              backward_compatible: false,
              command: ['clinic', 'migrate', '--force'],
            },
          }),
        ),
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

    // v3 migration succeeds, then /ready fails.
    harness.probe.respond('/up', [200]);
    harness.probe.respond('/ready', [503]);
    const v3Fail = await runCli(
      ['deploy', '--env', 'candidate', '--manifest', 'v3.json', '--json'],
      harness.ctx,
      COMMANDS,
    );
    expect(v3Fail.exit).toBe(1);

    // Rollback to v1 MUST be refused because v3's incompatible forward-only migration already ran.
    const rb = await runCli(['rollback', '--env', 'candidate', '--json'], harness.ctx, COMMANDS);
    expect(rb.exit).toBe(1);
    expect(JSON.parse(rb.stdout)).toMatchObject({
      ok: false,
      refusals: [{ code: 'migration-not-backward-compatible' }],
    });
  });

  it('2b. rejects manifests where migrations run without explicit forward_only, backward_compatible, and migration command', () => {
    const missingCompat = parseReleaseManifest(
      JSON.stringify(
        validManifest({
          migrations: { forward_only: true, command: ['clinic', 'migrate', '--force'] },
        }),
      ),
    );
    expect(missingCompat.manifest).toBeNull();

    const notForwardOnly = parseReleaseManifest(
      JSON.stringify(
        validManifest({
          migrations: {
            forward_only: false,
            backward_compatible: true,
            command: ['clinic', 'migrate', '--force'],
          },
        }),
      ),
    );
    expect(notForwardOnly.manifest).toBeNull();

    const missingCommand = parseReleaseManifest(
      JSON.stringify(
        validManifest({
          migrations: { forward_only: true, backward_compatible: true },
        }),
      ),
    );
    expect(missingCommand.manifest).toBeNull();

    const bareTrue = parseReleaseManifest(JSON.stringify(validManifest({ migrations: true })));
    expect(bareTrue.manifest).toBeNull();
  });

  it('2c. defaults missing migrationsBackwardCompatible in stored state to false (fail-closed)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'atelier-state-failclosed-'));
    try {
      const store = fileStateStore(dir);
      const stateDir = join(dir, 'state');
      const { mkdirSync } = await import('node:fs');
      mkdirSync(stateDir, { recursive: true });
      writeFileSync(
        join(stateDir, 'candidate.json'),
        JSON.stringify({
          env: 'candidate',
          active: {
            id: 'dep_1',
            env: 'candidate',
            release: {
              app: 'clinic',
              version: '0.2.0',
              digest: DIGEST_V2,
              requirements: ['CLN-1.1'],
              secrets: [],
              flags: [],
              migrations: true,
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
            previousDigest: DIGEST_V1,
          },
          history: [],
          flags: [],
        }),
        'utf8',
      );
      const loaded = await store.loadEnv('candidate');
      expect(loaded?.active?.release.migrationsBackwardCompatible).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('3a. builds flag audit lines strictly from validated fields so console stdout secrets never leak', async () => {
    const leakedSecret = 'LEAKED_CONSOLE_SECRET_VALUE_777';
    const runner: ProcessRunner = {
      run(_file, args) {
        const sub = args[0] === '--context' ? args[2] : args[0];
        if (sub === 'inspect') {
          return Promise.resolve({
            exitCode: 0,
            stdout: JSON.stringify([
              {
                Id: 'ctr-owned',
                Name: '/atelier-platform-candidate',
                State: { Running: true },
                Config: {
                  Image: DIGEST_V1,
                  Labels: {
                    'atelier.platform.managed': 'true',
                    'atelier.platform.namespace': 'atelier-platform',
                    'atelier.platform.env': 'candidate',
                    'atelier.platform.app': 'clinic',
                  },
                },
                NetworkSettings: { Ports: {} },
              },
            ]),
            stderr: '',
          });
        }
        return Promise.resolve({
          exitCode: 0,
          stdout: JSON.stringify({ audit: `console echoed ${leakedSecret}` }),
          stderr: '',
        });
      },
    };
    const appConsole = containerExecAppConsole({
      binary: 'docker',
      clock: fakeClock(),
      runner,
    });
    const res = await appConsole.setFlag(
      { containerId: 'ctr-owned', app: 'clinic', env: 'candidate' },
      'appointment-reminders',
      'on',
    );
    expect(res.audit).not.toContain(leakedSecret);
    expect(JSON.stringify(res)).not.toContain(leakedSecret);
  });

  it('3b. drops host-env secret fallback, denies BWS_ACCESS_TOKEN, and surfaces bws failures', async () => {
    const failingRunner: ProcessRunner = {
      run() {
        return Promise.resolve({ exitCode: 1, stdout: '', stderr: 'bws error with SECRET=xyz' });
      },
    };
    const noTokenProvider = bwsSecretsProvider({
      runner: failingRunner,
      env: { DATABASE_URL: 'postgres://host-env-must-not-be-used' },
    });
    await expect(noTokenProvider.resolve(['DATABASE_URL'], 'candidate')).rejects.toThrow(/bws/i);

    const tokenProvider = bwsSecretsProvider({
      runner: failingRunner,
      env: { BWS_ACCESS_TOKEN: 'tok', DATABASE_URL: 'postgres://host-env-must-not-be-used' },
    });
    await expect(tokenProvider.resolve(['BWS_ACCESS_TOKEN'], 'candidate')).rejects.toThrow(
      /BWS_ACCESS_TOKEN/,
    );
    await expect(tokenProvider.resolve(['DATABASE_URL'], 'candidate')).rejects.toThrow(/bws/i);
  });

  it('3c. denies reserved environment variable names in manifest.secrets', () => {
    for (const bad of [
      'PATH',
      'LD_PRELOAD',
      'DOCKER_HOST',
      'DOCKER_CONTEXT',
      'PORT',
      'ATELIER_ENV',
      'BWS_ACCESS_TOKEN',
    ]) {
      const res = parseReleaseManifest(JSON.stringify(validManifest({ secrets: [bad] })));
      expect(res.manifest, bad).toBeNull();
    }
  });

  it('3d. refuses deploy in preflight before running migrations when a declared secret is missing', async () => {
    const harness = fakeHarness({
      files: {
        '/repo/manifest.json': JSON.stringify(validManifest({ secrets: ['DATABASE_URL'] })),
      },
      secrets: {},
    });
    const res = await runCli(
      ['deploy', '--env', 'candidate', '--manifest', 'manifest.json', '--json'],
      harness.ctx,
      COMMANDS,
    );
    expect(res.exit).toBe(1);
    expect(harness.runtime.tasks).toHaveLength(0);
    expect(harness.runtime.started).toHaveLength(0);
  });

  it('4a. refuses docker/podman operations when DOCKER_HOST or DOCKER_CONTEXT points off-host', async () => {
    const sim = ociSimulator('docker');
    const remoteHost = dockerRuntime({
      namespace: 'sec',
      runner: sim,
      baseEnv: { DOCKER_HOST: 'tcp://10.0.0.5:2375' },
    });
    await expect(remoteHost.listServices()).rejects.toThrow(/DOCKER_HOST|local/i);

    const remoteCtx = dockerRuntime({
      namespace: 'sec',
      runner: sim,
      baseEnv: { DOCKER_CONTEXT: 'prod-vps' },
    });
    await expect(remoteCtx.listServices()).rejects.toThrow(/DOCKER_CONTEXT|local/i);

    const podSim = ociSimulator('podman');
    const remotePodman = podmanRuntime({
      namespace: 'sec',
      runner: podSim,
      baseEnv: { CONTAINER_HOST: 'ssh://root@prod/run/podman/podman.sock' },
    });
    await expect(remotePodman.listServices()).rejects.toThrow(/CONTAINER_HOST|local/i);
  });

  it('4b. verifies ownership labels before removing, replacing, or execing into a container', async () => {
    let removedOrExeced = false;
    const unownedRunner: ProcessRunner = {
      run(_file, args) {
        const sub = args[0] === '--context' ? args[2] : args[0];
        if (sub === 'inspect') {
          return Promise.resolve({
            exitCode: 0,
            stdout: JSON.stringify([
              {
                Id: 'foreign-ctr',
                Name: '/sec-candidate',
                State: { Running: true },
                Config: { Image: 'postgres:17', Labels: {} },
                NetworkSettings: { Ports: {} },
              },
            ]),
            stderr: '',
          });
        }
        if (sub === 'rm' || sub === 'exec') {
          removedOrExeced = true;
        }
        return Promise.resolve({ exitCode: 0, stdout: '', stderr: '' });
      },
    };
    const runtime = dockerRuntime({ namespace: 'sec', runner: unownedRunner });
    await expect(runtime.stopService('candidate')).rejects.toThrow(/ownership|managed/i);

    const consoleAdapter = containerExecAppConsole({
      binary: 'docker',
      clock: fakeClock(),
      runner: unownedRunner,
    });
    await expect(
      consoleAdapter.setFlag(
        { containerId: 'foreign-ctr', app: 'clinic', env: 'candidate' },
        'appointment-reminders',
        'on',
      ),
    ).rejects.toThrow(/ownership|managed/i);
    expect(removedOrExeced).toBe(false);
  });

  it('5. keeps the previous container running and reports degraded on a failed deploy', async () => {
    const harness = fakeHarness({
      files: {
        '/repo/v1.json': JSON.stringify(
          validManifest({ version: '0.1.0', image_digest: DIGEST_V1 }),
        ),
        '/repo/v2.json': JSON.stringify(
          validManifest({ version: '0.2.0', image_digest: DIGEST_V2 }),
        ),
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
    const v1Service = await harness.runtime.inspectService('candidate');
    expect(v1Service?.running).toBe(true);

    // v2 fails readiness: v1 MUST stay running and env MUST report degraded.
    harness.probe.respond('/up', [200]);
    harness.probe.respond('/ready', [503]);
    const v2Res = await runCli(
      ['deploy', '--env', 'candidate', '--manifest', 'v2.json', '--json'],
      harness.ctx,
      COMMANDS,
    );
    expect(v2Res.exit).toBe(1);
    expect(JSON.parse(v2Res.stdout)).toMatchObject({
      ok: false,
      data: { environment: { status: 'degraded' } },
    });
    const stillRunning = await harness.runtime.inspectService('candidate');
    expect(stillRunning?.containerId).toBe(v1Service?.containerId);
    expect(stillRunning?.running).toBe(true);
  });

  it('6. skips malformed and unknown-kind event lines with warnings and supports v=1 with nullable alert digest', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'atelier-events-tolerant-'));
    try {
      const validAlert = {
        v: 1,
        id: 'evt_alert',
        kind: 'alert.fired',
        time: '2026-12-26T18:00:00.000Z',
        env: 'candidate',
        digest: null,
        requirements: ['CLN-1.1'],
        payload: { alert: 'high-error-rate' },
      };
      writeFileSync(
        join(dir, 'candidate.jsonl'),
        [
          '{not json',
          JSON.stringify({ ...validAlert, id: 'evt_future', kind: 'future.event' }),
          JSON.stringify(validAlert),
        ].join('\n') + '\n',
        'utf8',
      );
      const sink = fileEventSink(dir);
      const result = await sink.read('candidate');
      expect(result.events).toEqual([validAlert]);
      expect(result.warnings.map((w) => w.code)).toEqual(['event-malformed', 'event-unknown-kind']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('7. rejects HTTP redirects and accepts loopback [::1] in fetchHttpProbe', async () => {
    const server = createServer((req, res) => {
      if (req.url === '/redirect') {
        res.writeHead(302, { location: '/ok' });
        res.end();
        return;
      }
      res.writeHead(200);
      res.end('ok');
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        resolve();
      });
    });
    try {
      const address = server.address();
      if (address === null || typeof address === 'string') throw new Error('expected port');
      const probe = fetchHttpProbe();
      const redir = await probe.check(`http://127.0.0.1:${String(address.port)}`, '/redirect');
      expect(redir.ok).toBe(false);
      expect(redir.status).toBe(302);

      // [::1] must not be rejected by the default allowlist (even if unreachable on IPv6).
      const ipv6 = await probe.check('http://[::1]:1', '/up');
      expect(ipv6.path).toBe('/up');
    } finally {
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    }
  });

  it('8. requires immutable name@sha256:<64 hex> image_digest by default', () => {
    const mutable = parseReleaseManifest(
      JSON.stringify(validManifest({ image_digest: 'clinic:0.1.0' })),
    );
    expect(mutable.manifest).toBeNull();
    expect(mutable.refusals.some((r) => r.message.includes('image_digest'))).toBe(true);
  });

  it('9. exits 1 on internal errors and documents 0 ok, 1 error, 2 usage, 3 blocked by a gate', async () => {
    const errRes = internalFailure(['deploy', '--json'], new Error('boom'));
    expect(errRes.exit).toBe(1);

    const { ctx } = fakeHarness();
    const helpRes = await runCli(['--help'], ctx, COMMANDS);
    expect(helpRes.stdout).toContain('3 blocked by a gate');
  });

  it('11. resets candidate database, reruns migrations, re-applies flags, and refuses non-candidate envs', async () => {
    const harness = fakeHarness({
      files: { '/repo/v1.json': JSON.stringify(validManifest()) },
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
          ['flag', 'set', 'appointment-reminders', 'on', '--env', 'candidate'],
          harness.ctx,
          COMMANDS,
        )
      ).exit,
    ).toBe(0);

    const refused = await runCli(['reset', '--env', 'staging', '--json'], harness.ctx, COMMANDS);
    expect(refused.exit).toBe(1);

    const reset = await runCli(['reset', '--env', 'candidate', '--json'], harness.ctx, COMMANDS);
    expect(reset.exit, reset.stdout + reset.stderr).toBe(0);
    expect(harness.runtime.resetDbs).toEqual(['candidate']);
    expect(harness.runtime.tasks.map((t) => t.spec.command)).toEqual([
      ['clinic', 'migrate', '--force'],
      ['clinic', 'migrate', '--force'],
    ]);
    expect(harness.appConsole.calls).toHaveLength(2);
  });

  it('minor-1. ends a hung migration in deploy.failed via child process timeout', async () => {
    const harness = fakeHarness({
      files: { '/repo/v1.json': JSON.stringify(validManifest()) },
      secrets: { DATABASE_URL: 'postgres://local/clinic' },
    });
    harness.runtime.setTaskHandler(() => ({ exitCode: 124, timedOut: true }));
    const res = await runCli(
      ['deploy', '--env', 'candidate', '--manifest', 'v1.json', '--json'],
      harness.ctx,
      COMMANDS,
    );
    expect(res.exit).toBe(1);
    expect(JSON.parse(res.stdout)).toMatchObject({
      ok: false,
      refusals: [{ code: 'migration-failed' }],
      data: { event: { kind: 'deploy.failed', payload: { timedOut: true } } },
    });
  });
});
