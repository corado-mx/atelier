// Opt-in live Podman contract run, skipped by default unless `ATELIER_PLATFORM_LIVE_PODMAN=1`.

import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { describe } from 'vitest';
import { realPorts } from '../../src/adapters/index.ts';
import { containerExecAppConsole, podmanRuntime } from '../../src/adapters/oci-runtime.ts';
import { appConsoleContract } from '../src/contracts/app-console.contract.ts';
import { runtimeContract } from '../src/contracts/runtime.contract.ts';

const livePodman = process.env['ATELIER_PLATFORM_LIVE_PODMAN'] === '1';
const podmanImage = process.env['ATELIER_PLATFORM_PODMAN_IMAGE'] ?? 'clinic:local';

describe.skipIf(!livePodman)('opt-in live Podman contracts', () => {
  runtimeContract('podman (real)', () => {
    const namespace = `ap-pod-${randomUUID().slice(0, 8)}`;
    const runtime = podmanRuntime({ namespace });
    return {
      runtime,
      image: podmanImage,
      okTaskCommand: ['clinic', 'migrate', '--force'],
      failTaskCommand: ['clinic', 'migrate', '--force'],
      cleanup: async () => {
        const services = await runtime.listServices();
        for (const service of services) {
          await runtime.stopService(service.env);
        }
        await runtime.stopDatabase('candidate').catch(() => undefined);
      },
    };
  });

  appConsoleContract('podman exec (real)', async () => {
    const namespace = `ap-pod-exec-${randomUUID().slice(0, 8)}`;
    const runtime = podmanRuntime({ namespace });
    const appConsole = containerExecAppConsole({
      binary: 'podman',
      namespace,
      clock: realPorts(tmpdir()).clock,
    });
    const staged = await runtime.stageService({
      env: 'candidate',
      app: 'clinic',
      version: '0.1.0-podman',
      image: podmanImage,
      port: 8080,
      vars: { APP_ENV: 'candidate', PORT: '8080' },
    });
    const service = await runtime.promoteService('candidate', staged.containerId);
    return {
      appConsole,
      target: { containerId: service.containerId, app: 'clinic', env: 'candidate' },
      failingFlag: 'broken-flag',
      cleanup: async () => {
        await runtime.stopService('candidate');
      },
    };
  });
});
