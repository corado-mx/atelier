// Red-first regression tests reproducing every COR-141 council round-3 finding against c21c321.

import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dockerRuntime, podmanRuntime } from '../../src/adapters/oci-runtime.ts';
import { fetchHttpProbe } from '../../src/adapters/probe.ts';
import type { ProcessRunner } from '../../src/adapters/process.ts';
import { bwsSecretsProvider } from '../../src/adapters/secrets.ts';
import { runCli } from '../../src/cli/run.ts';
import { parseReleaseManifest } from '../../src/manifest.ts';
import { COMMANDS } from '../../src/registry.ts';
import { cleanTestEnv } from '../src/clean-env.ts';
import { ociSimulator } from '../src/fakes/oci-daemon.ts';
import { fakeHarness } from '../src/fakes/support.ts';

const DIGEST_V1 = 'clinic@sha256:1111111111111111111111111111111111111111111111111111111111111111';
const DIGEST_V2 = 'clinic@sha256:2222222222222222222222222222222222222222222222222222222222222222';
const DIGEST_V3 = 'clinic@sha256:3333333333333333333333333333333333333333333333333333333333333333';

function manifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    app: 'clinic',
    version: '0.1.0',
    image_digest: DIGEST_V1,
    requirements: [{ id: 'CLN-1.1', evidence: ['ev-1'] }],
    secrets: [],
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

describe('COR-141 round-3 council regressions', () => {
  it('1. prevents rollback race when an incompatible migration barrier lands while rollback is paused before promotion', async () => {
    const harness = fakeHarness({
      files: {
        '/repo/v1.json': JSON.stringify(manifest({ version: '0.1.0', image_digest: DIGEST_V1 })),
        '/repo/v2.json': JSON.stringify(manifest({ version: '0.2.0', image_digest: DIGEST_V2 })),
        '/repo/v3.json': JSON.stringify(
          manifest({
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

    // Pause rollback right after staging/probing and inject an incompatible migration barrier
    // (simulating Codex's paused rollback race).
    const origWait = harness.probe.waitUntilOk.bind(harness.probe);
    let injected = false;
    harness.probe.waitUntilOk = async (baseUrl, path, timeoutMs) => {
      const result = await origWait(baseUrl, path, timeoutMs);
      if (!injected && path === '/ready') {
        injected = true;
        const current = await harness.state.loadEnv('candidate');
        if (current !== undefined) {
          await harness.state.saveEnv({
            ...current,
            history: [],
            migrationBarrier: {
              releaseVersion: '0.3.0',
              digest: DIGEST_V3,
              at: '2026-12-26T18:10:00.000Z',
              reason: 'incompatible v3 migration ran during paused rollback',
            },
          });
        }
      }
      return result;
    };

    const rb = await runCli(['rollback', '--env', 'candidate', '--json'], harness.ctx, COMMANDS);
    expect(rb.exit).toBe(1);
    expect(JSON.parse(rb.stdout)).toMatchObject({
      ok: false,
      refusals: [{ code: 'migration-not-backward-compatible' }],
    });
    // v1 must NOT have been promoted and the barrier must still exist.
    const after = await harness.state.loadEnv('candidate');
    expect(after?.migrationBarrier?.digest).toBe(DIGEST_V3);
    expect((await harness.runtime.inspectService('candidate'))?.image).toBe(DIGEST_V2);
  });

  it('1b. serializes concurrent mutations on the same environment via per-env lock', async () => {
    const harness = fakeHarness({
      files: {
        '/repo/v1.json': JSON.stringify(manifest({ version: '0.1.0', image_digest: DIGEST_V1 })),
        '/repo/v2.json': JSON.stringify(manifest({ version: '0.2.0', image_digest: DIGEST_V2 })),
        '/repo/v3.json': JSON.stringify(
          manifest({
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

    const order: string[] = [];
    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let firstProbePaused = false;
    const origWait = harness.probe.waitUntilOk.bind(harness.probe);
    harness.probe.waitUntilOk = async (baseUrl, path, timeoutMs) => {
      if (!firstProbePaused && path === '/ready') {
        firstProbePaused = true;
        order.push('rollback:probe-start');
        await gate;
        order.push('rollback:probe-end');
      }
      return origWait(baseUrl, path, timeoutMs);
    };
    const origRunTask = harness.runtime.runTask.bind(harness.runtime);
    harness.runtime.runTask = async (spec) => {
      order.push('v3:migrate');
      return origRunTask(spec);
    };

    const rollbackPromise = runCli(
      ['rollback', '--env', 'candidate', '--json'],
      harness.ctx,
      COMMANDS,
    );
    // Yield so rollback enters its probe phase inside the lock.
    await new Promise((resolve) => setTimeout(resolve, 20));
    const deployV3Promise = runCli(
      ['deploy', '--env', 'candidate', '--manifest', 'v3.json', '--json'],
      harness.ctx,
      COMMANDS,
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    // While rollback holds the env lock, v3's migration must NOT have started yet.
    expect(order).toEqual(['rollback:probe-start']);
    releaseFirst();
    const [rbRes, v3Res] = await Promise.all([rollbackPromise, deployV3Promise]);
    expect(rbRes.exit).toBe(0);
    expect(v3Res.exit).toBe(0);
    expect(order).toEqual(['rollback:probe-start', 'rollback:probe-end', 'v3:migrate']);
  });

  it('2. refuses ready equal to health, refuses protocol-relative // paths, and cleans up staged container if probe throws', async () => {
    const sameAsHealth = parseReleaseManifest(JSON.stringify(manifest({ ready: '/up' })));
    expect(sameAsHealth.manifest).toBeNull();

    const protocolRelative = parseReleaseManifest(
      JSON.stringify(manifest({ ready: '//127.0.0.1:9999/ready' })),
    );
    expect(protocolRelative.manifest).toBeNull();

    // Even direct fetchHttpProbe must refuse a protocol-relative path reaching another server.
    const otherServer = createServer((_req, res) => {
      res.writeHead(200);
      res.end('other');
    });
    await new Promise<void>((resolve) => {
      otherServer.listen(0, '127.0.0.1', () => {
        resolve();
      });
    });
    try {
      const addr = otherServer.address();
      if (addr === null || typeof addr === 'string') throw new Error('expected port');
      const probe = fetchHttpProbe();
      await expect(
        probe.check('http://127.0.0.1:1', `//127.0.0.1:${String(addr.port)}/ready`),
      ).rejects.toThrow(/origin|canonical|path/i);
    } finally {
      await new Promise<void>((resolve) => {
        otherServer.close(() => {
          resolve();
        });
      });
    }

    // If probe throws during deploy, staged container must be removed and deploy.failed written.
    const harness = fakeHarness({
      files: { '/repo/v1.json': JSON.stringify(manifest()) },
    });
    const removedIds: string[] = [];
    const origRemove = harness.runtime.removeContainer.bind(harness.runtime);
    harness.runtime.removeContainer = async (id, env) => {
      removedIds.push(id);
      await origRemove(id, env);
    };
    harness.probe.waitUntilOk = () => Promise.reject(new Error('probe boom'));
    const res = await runCli(
      ['deploy', '--env', 'candidate', '--manifest', 'v1.json', '--json'],
      harness.ctx,
      COMMANDS,
    );
    expect(res.exit).toBe(1);
    expect(removedIds.length).toBe(1);
    const { events } = await harness.events.read('candidate');
    expect(events.map((e) => e.kind)).toEqual(['deploy.failed']);
  });

  it('3. passes --context default on every docker call (overriding saved non-default context) and refuses podman CONTAINER_CONNECTION / CONTAINER_HOST', async () => {
    const dockerConfigDir = mkdtempSync(join(tmpdir(), 'atelier-docker-cfg-'));
    try {
      mkdirSync(dockerConfigDir, { recursive: true });
      writeFileSync(
        join(dockerConfigDir, 'config.json'),
        JSON.stringify({ currentContext: 'prod-remote' }),
        'utf8',
      );
      const sim = ociSimulator('docker');
      const rt = dockerRuntime({
        namespace: 'ctx-test',
        runner: sim,
        baseEnv: { DOCKER_CONFIG: dockerConfigDir },
      });
      await rt.listServices();
      expect(sim.calls.length).toBeGreaterThan(0);
      for (const call of sim.calls) {
        expect(call.args.slice(0, 2)).toEqual(['--context', 'default']);
      }
    } finally {
      rmSync(dockerConfigDir, { recursive: true, force: true });
    }

    const podSim = ociSimulator('podman');
    const connPodman = podmanRuntime({
      namespace: 'pod-test',
      runner: podSim,
      baseEnv: { CONTAINER_CONNECTION: 'prod-remote' },
    });
    await expect(connPodman.listServices()).rejects.toThrow(/CONTAINER_CONNECTION/i);

    const hostPodman = podmanRuntime({
      namespace: 'pod-test',
      runner: podSim,
      baseEnv: { CONTAINER_HOST: 'unix:///run/podman/podman.sock' },
    });
    await expect(hostPodman.listServices()).rejects.toThrow(/CONTAINER_HOST/i);
  });

  it('4. restores old container when swap rename fails and emits deploy.failed + degraded when promote or removeContainer throws', async () => {
    // 4a. Mid-swap failure restores old active container to its canonical name and omits raw stderr.
    const sim = ociSimulator('docker');
    let failSwapRename = false;
    const wrappedRunner: ProcessRunner = {
      run(file, args, opts) {
        const subIdx = args[0] === '--context' ? 2 : 0;
        if (args[subIdx] === 'rename' && args[subIdx + 2] === 'swap-candidate' && failSwapRename) {
          failSwapRename = false;
          return Promise.resolve({
            exitCode: 1,
            stdout: '',
            stderr: 'RAW_SENSITIVE_DOCKER_DIAGNOSTIC',
            timedOut: false,
          });
        }
        return sim.run(file, args, opts);
      },
    };
    const rt = dockerRuntime({ namespace: 'swap', runner: wrappedRunner });
    const s1 = await rt.stageService({
      env: 'candidate',
      app: 'clinic',
      version: '0.1.0',
      image: DIGEST_V1,
      port: 8080,
      vars: {},
    });
    const active1 = await rt.promoteService('candidate', s1.containerId);
    const s2 = await rt.stageService({
      env: 'candidate',
      app: 'clinic',
      version: '0.2.0',
      image: DIGEST_V2,
      port: 8080,
      vars: {},
    });
    failSwapRename = true;
    await expect(rt.promoteService('candidate', s2.containerId)).rejects.toThrow(/promote/i);
    // Verify raw diagnostics are omitted from the thrown error.
    failSwapRename = true;
    const errMsg = await rt
      .promoteService('candidate', s2.containerId)
      .then(() => '')
      .catch((error: unknown) => (error instanceof Error ? error.message : String(error)));
    expect(errMsg).not.toContain('RAW_SENSITIVE_DOCKER_DIAGNOSTIC');
    const restored = await rt.inspectService('candidate');
    expect(restored?.containerId).toBe(active1.containerId);
    expect(restored?.running).toBe(true);

    // 4b. Rollback promote failure emits deploy.failed + degraded (not bare exit 1 with no event).
    const harness = fakeHarness({
      files: {
        '/repo/v1.json': JSON.stringify(manifest({ version: '0.1.0', image_digest: DIGEST_V1 })),
        '/repo/v2.json': JSON.stringify(manifest({ version: '0.2.0', image_digest: DIGEST_V2 })),
      },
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
    const origPromote = harness.runtime.promoteService.bind(harness.runtime);
    harness.runtime.promoteService = () => Promise.reject(new Error('promote failed'));
    const rbFail = await runCli(
      ['rollback', '--env', 'candidate', '--json'],
      harness.ctx,
      COMMANDS,
    );
    expect(rbFail.exit).toBe(1);
    expect(JSON.parse(rbFail.stdout)).toMatchObject({
      ok: false,
      data: { environment: { status: 'degraded' }, event: { kind: 'deploy.failed' } },
    });
    expect((await harness.events.read('candidate')).events.at(-1)?.kind).toBe('deploy.failed');

    // 4c. removeContainer throwing during failed-probe cleanup on deploy & rollback still emits deploy.failed + degraded.
    harness.runtime.promoteService = origPromote;
    harness.runtime.removeContainer = () => Promise.reject(new Error('rm boom'));
    harness.probe.respond('/up', [200]);
    harness.probe.respond('/ready', [503]);
    const deployRmFail = await runCli(
      ['deploy', '--env', 'candidate', '--manifest', 'v2.json', '--json'],
      harness.ctx,
      COMMANDS,
    );
    expect(deployRmFail.exit).toBe(1);
    expect(JSON.parse(deployRmFail.stdout)).toMatchObject({
      ok: false,
      data: { environment: { status: 'degraded' }, event: { kind: 'deploy.failed' } },
    });

    const rbRmFail = await runCli(
      ['rollback', '--env', 'candidate', '--json'],
      harness.ctx,
      COMMANDS,
    );
    expect(rbRmFail.exit).toBe(1);
    expect(JSON.parse(rbRmFail.stdout)).toMatchObject({
      ok: false,
      data: { environment: { status: 'degraded' }, event: { kind: 'deploy.failed' } },
    });
  });

  it('5. runs bws with --no-inherit-env and absolute node path so host-only secrets are never resolved', async () => {
    let seenArgs: readonly string[] = [];
    const runner: ProcessRunner = {
      run(_file, args, opts) {
        seenArgs = args;
        // Simulate real `bws run --no-inherit-env`: only Bitwarden secrets exist, never host env.
        const noInherit = args.includes('--no-inherit-env');
        const bitwardenSecrets: Record<string, string> = {};
        const effectiveEnv = noInherit
          ? bitwardenSecrets
          : { ...(opts?.env ?? {}), ...bitwardenSecrets };
        const requested = args.slice(args.indexOf('-e') + 2);
        const out: Record<string, string> = {};
        for (const k of requested) {
          if (effectiveEnv[k] !== undefined) out[k] = effectiveEnv[k];
        }
        return Promise.resolve({
          exitCode: 0,
          stdout: JSON.stringify(out),
          stderr: '',
          timedOut: false,
        });
      },
    };
    const provider = bwsSecretsProvider({
      runner,
      env: { BWS_ACCESS_TOKEN: 'tok', HOST_ONLY_SECRET: 'must-not-leak-from-host' },
      allowedEnvs: ['candidate'],
    });
    const bundle = await provider.resolve(['HOST_ONLY_SECRET'], 'candidate');
    expect(seenArgs).toContain('--no-inherit-env');
    const sepIdx = seenArgs.indexOf('--');
    expect(sepIdx).toBeGreaterThan(0);
    expect(isAbsolute(seenArgs[sepIdx + 1] ?? '')).toBe(true);
    expect(bundle.values).toEqual({});
    expect(bundle.missing).toEqual(['HOST_ONLY_SECRET']);

    expect(() =>
      bwsSecretsProvider({
        runner,
        nodeBin: 'node',
        env: { BWS_ACCESS_TOKEN: 'tok' },
      }),
    ).toThrow(/absolute/i);
  });

  it('6. reset drops/recreates Postgres via Runtime (never clinic db:wipe), refuses without migrations, and waits for /up and /ready', async () => {
    const harness = fakeHarness({
      files: {
        '/repo/v1.json': JSON.stringify(manifest()),
        '/repo/no-mig.json': JSON.stringify(
          manifest({ version: '0.2.0', image_digest: DIGEST_V2, migrations: false }),
        ),
      },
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
    // Reset must NOT invoke `clinic db:wipe` and MUST wait for /up and /ready.
    harness.probe.respond('/up', [200]);
    harness.probe.respond('/ready', [503]);
    const resetUnready = await runCli(
      ['reset', '--env', 'candidate', '--json'],
      harness.ctx,
      COMMANDS,
    );
    expect(resetUnready.exit).toBe(1);
    expect(harness.runtime.tasks.some((t) => t.spec.command.includes('db:wipe'))).toBe(false);

    // Deploy a manifest without migrations: reset must refuse.
    harness.probe.respond('/up', [200]);
    harness.probe.respond('/ready', [200]);
    expect(
      (
        await runCli(
          ['deploy', '--env', 'candidate', '--manifest', 'no-mig.json'],
          harness.ctx,
          COMMANDS,
        )
      ).exit,
    ).toBe(0);
    const resetNoMig = await runCli(
      ['reset', '--env', 'candidate', '--json'],
      harness.ctx,
      COMMANDS,
    );
    expect(resetNoMig.exit).toBe(1);
    expect(JSON.parse(resetNoMig.stdout)).toMatchObject({
      ok: false,
      refusals: [{ code: 'no-migration-command' }],
    });
  });

  it('7. clean-env preserves ATELIER_PLATFORM_LIVE_PODMAN and ATELIER_PLATFORM_PODMAN_IMAGE', () => {
    const sampleEnv: Record<string, string | undefined> = {
      ATELIER_PLATFORM_LIVE_PODMAN: '1',
      ATELIER_PLATFORM_PODMAN_IMAGE: 'clinic:test',
      ATELIER_PLATFORM_RUNTIME: 'podman',
      BWS_ACCESS_TOKEN: 'secret-tok',
      PATH: '/usr/bin',
    };
    cleanTestEnv(sampleEnv);
    expect(sampleEnv['ATELIER_PLATFORM_LIVE_PODMAN']).toBe('1');
    expect(sampleEnv['ATELIER_PLATFORM_PODMAN_IMAGE']).toBe('clinic:test');
    expect(sampleEnv['ATELIER_PLATFORM_RUNTIME']).toBeUndefined();
    expect(sampleEnv['BWS_ACCESS_TOKEN']).toBeUndefined();
    expect(sampleEnv['PATH']).toBe('/usr/bin');
  });
});
