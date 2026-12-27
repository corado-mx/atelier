import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { realPorts } from '../../src/adapters/index.ts';
import { runCli } from '../../src/cli/run.ts';
import { COMMANDS } from '../../src/registry.ts';
import { buildTestClinicImage, type BuiltTestImage } from '../src/test-image.ts';

const execFileAsync = promisify(execFile);

let v1Image: BuiltTestImage | undefined;
let v2Image: BuiltTestImage | undefined;

beforeAll(async () => {
  const runId = randomUUID().slice(0, 8);
  [v1Image, v2Image] = await Promise.all([
    buildTestClinicImage(`atelier-platform-func-clinic:v1-${runId}`, '0.1.0'),
    buildTestClinicImage(`atelier-platform-func-clinic:v2-${runId}`, '0.2.0'),
  ]);
});

afterAll(async () => {
  await Promise.all([v1Image?.remove(), v2Image?.remove()]);
});

describe('atelier-platform local candidate lifecycle', () => {
  it('deploys v1 and v2 to local candidate, verifies /up and /ready, flips a flag, resets, and rolls back to actual v1 image', async () => {
    if (v1Image === undefined || v2Image === undefined) {
      throw new Error('test images were not built');
    }
    const workspace = mkdtempSync(join(tmpdir(), 'atelier-platform-func-'));
    const namespace = `ap-func-${randomUUID().slice(0, 8)}`;
    const ports = realPorts(workspace, {
      runtime: 'docker',
      namespace,
      probeTimeoutMs: 30_000,
      allowMutableImageRefs: true,
    });
    const ctx = { cwd: workspace, ports };

    try {
      const v1Manifest = join(workspace, 'manifest-v1.json');
      const v2Manifest = join(workspace, 'manifest-v2.json');
      writeFileSync(
        v1Manifest,
        JSON.stringify(
          {
            app: 'clinic',
            version: '0.1.0',
            image_digest: v1Image.tag,
            requirements: [{ id: 'CLN-1.1', evidence: ['ev-v1'] }],
            secrets: [],
            flags: ['appointment-reminders'],
            migrations: {
              forward_only: true,
              backward_compatible: true,
              command: ['clinic', 'migrate', '--force'],
            },
            health: '/up',
            ready: '/ready',
          },
          null,
          2,
        ),
        'utf8',
      );
      writeFileSync(
        v2Manifest,
        JSON.stringify(
          {
            app: 'clinic',
            version: '0.2.0',
            image_digest: v2Image.tag,
            requirements: [{ id: 'CLN-2.1', evidence: ['ev-v2'] }],
            secrets: [],
            flags: ['appointment-reminders'],
            migrations: {
              forward_only: true,
              backward_compatible: true,
              command: ['clinic', 'migrate', '--force'],
            },
            health: '/up',
            ready: '/ready',
          },
          null,
          2,
        ),
        'utf8',
      );

      // 1. Deploy v1 to candidate -> migrates, stages, probes /up and /ready, promotes, emits deploy.succeeded.
      const deployV1 = await runCli(
        ['deploy', '--env', 'candidate', '--manifest', v1Manifest, '--json'],
        ctx,
        COMMANDS,
      );
      expect(deployV1.exit, deployV1.stdout + deployV1.stderr).toBe(0);
      const deployV1Json = JSON.parse(deployV1.stdout) as {
        ok: boolean;
        data: { deployment: { url: string; health: { ok: boolean }; ready: { ok: boolean } } };
      };
      expect(deployV1Json.ok).toBe(true);
      expect(deployV1Json.data.deployment.health.ok).toBe(true);
      expect(deployV1Json.data.deployment.ready.ok).toBe(true);

      const upV1 = await fetch(new URL('/up', deployV1Json.data.deployment.url));
      const readyV1 = await fetch(new URL('/ready', deployV1Json.data.deployment.url));
      expect(upV1.status).toBe(200);
      expect(readyV1.status).toBe(200);
      expect(await readyV1.json()).toMatchObject({ status: 'ready', bakedVersion: '0.1.0' });

      // 2. Deploy v2 to candidate (so v1 becomes the rollback target).
      const deployV2 = await runCli(
        ['deploy', '--env', 'candidate', '--manifest', v2Manifest, '--json'],
        ctx,
        COMMANDS,
      );
      expect(deployV2.exit, deployV2.stdout + deployV2.stderr).toBe(0);
      const deployV2Json = JSON.parse(deployV2.stdout) as {
        ok: boolean;
        data: { deployment: { url: string } };
      };
      const readyV2 = await fetch(new URL('/ready', deployV2Json.data.deployment.url));
      expect(readyV2.status).toBe(200);
      expect(await readyV2.json()).toMatchObject({ status: 'ready', bakedVersion: '0.2.0' });

      // 3. Status reports healthy candidate on v2 with v1 as previous.
      const statusRes = await runCli(['status', '--env', 'candidate', '--json'], ctx, COMMANDS);
      expect(statusRes.exit).toBe(0);
      expect(JSON.parse(statusRes.stdout)).toMatchObject({
        ok: true,
        data: {
          environments: [
            {
              name: 'candidate',
              status: 'healthy',
              active: { release: { version: '0.2.0' } },
              previous: { version: '0.1.0' },
            },
          ],
        },
      });

      // 4. Write a persistent row in Postgres 17 and flip a flag through `clinic feature:set`.
      const createdAppt = await fetch(new URL('/appointments', deployV2Json.data.deployment.url), {
        method: 'POST',
      });
      expect(createdAppt.status).toBe(201);
      const beforeResetAppts = await fetch(
        new URL('/appointments', deployV2Json.data.deployment.url),
      );
      expect(await beforeResetAppts.json()).toEqual({ count: 1 });

      const flagRes = await runCli(
        ['flag', 'set', 'appointment-reminders', 'on', '--env', 'candidate', '--json'],
        ctx,
        COMMANDS,
      );
      expect(flagRes.exit, flagRes.stdout + flagRes.stderr).toBe(0);
      const liveFlags = await fetch(new URL('/flags', deployV2Json.data.deployment.url));
      expect(await liveFlags.json()).toEqual({ 'appointment-reminders': 'on' });
      const auditLines = await ports.state.readAudit('candidate');
      expect(auditLines.length).toBeGreaterThanOrEqual(1);
      expect(auditLines[0]).toContain('appointment-reminders');

      // 5. Reset candidate (`ap reset --env candidate`): drops & recreates Postgres DB, reruns
      // migrations, re-applies flags, and waits for /up and /ready.
      const resetRes = await runCli(['reset', '--env', 'candidate', '--json'], ctx, COMMANDS);
      expect(resetRes.exit, resetRes.stdout + resetRes.stderr).toBe(0);
      expect(JSON.parse(resetRes.stdout)).toMatchObject({
        ok: true,
        data: { event: { kind: 'deploy.succeeded', payload: { reset: true } } },
      });
      // Persistent Postgres row MUST be gone after Postgres-level drop+recreate, while flag is back!
      const afterResetAppts = await fetch(
        new URL('/appointments', deployV2Json.data.deployment.url),
      );
      expect(await afterResetAppts.json()).toEqual({ count: 0 });
      const flagsAfterReset = await fetch(new URL('/flags', deployV2Json.data.deployment.url));
      expect(await flagsAfterReset.json()).toEqual({ 'appointment-reminders': 'on' });
      const readyAfterReset = await fetch(new URL('/ready', deployV2Json.data.deployment.url));
      expect(readyAfterReset.status).toBe(200);
      expect(await readyAfterReset.json()).toMatchObject({
        status: 'ready',
        bakedVersion: '0.2.0',
        appointments: 0,
      });

      // 6. Roll back candidate to v1 and verify BOTH bakedVersion AND real Docker imageId match v1!
      const rollbackRes = await runCli(['rollback', '--env', 'candidate', '--json'], ctx, COMMANDS);
      expect(rollbackRes.exit, rollbackRes.stdout + rollbackRes.stderr).toBe(0);
      const rollbackJson = JSON.parse(rollbackRes.stdout) as {
        ok: boolean;
        data: { deployment: { url: string }; release: { version: string } };
      };
      expect(rollbackJson.data.release.version).toBe('0.1.0');
      const liveService = await ports.runtime.inspectService('candidate');
      expect(liveService?.imageId).toBe(v1Image.imageId);
      const readyAfterRollback = await fetch(new URL('/ready', rollbackJson.data.deployment.url));
      expect(readyAfterRollback.status).toBe(200);
      expect(await readyAfterRollback.json()).toMatchObject({
        status: 'ready',
        bakedVersion: '0.1.0',
      });

      // 7. Verify `platform/events/candidate.jsonl` recorded every expected v=1 event in order.
      const eventsPath = join(workspace, 'platform', 'events', 'candidate.jsonl');
      const lines = readFileSync(eventsPath, 'utf8')
        .trim()
        .split('\n')
        .map(
          (line) =>
            JSON.parse(line) as {
              v: number;
              kind: string;
              env: string;
              digest: string;
              requirements: string[];
              payload?: Record<string, unknown>;
            },
        );
      expect(lines.every((e) => e.v === 1)).toBe(true);
      expect(lines.map((e) => e.kind)).toEqual([
        'deploy.succeeded',
        'deploy.succeeded',
        'flag.changed',
        'deploy.succeeded',
        'release.rolled_back',
      ]);
      expect(lines[3]?.payload?.['reset']).toBe(true);
      expect(lines[4]).toMatchObject({
        env: 'candidate',
        digest: v1Image.tag,
        requirements: ['CLN-1.1'],
      });
    } finally {
      await ports.runtime.stopService('candidate').catch(() => undefined);
      await ports.runtime.stopDatabase('candidate').catch(() => undefined);
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  it('executes the bundled dist/atelier-platform.mjs binary cleanly', async () => {
    const bin = join(import.meta.dirname, '..', '..', 'dist', 'atelier-platform.mjs');
    const { stdout } = await execFileAsync(process.execPath, [bin, '--help']);
    expect(stdout).toContain('Usage: atelier-platform (ap)');
  });
});
