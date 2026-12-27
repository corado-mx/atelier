import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { afterAll, beforeAll } from 'vitest';
import { realPorts } from '../../src/adapters/index.ts';
import { containerExecAppConsole, dockerRuntime } from '../../src/adapters/oci-runtime.ts';
import { appConsoleContract } from '../src/contracts/app-console.contract.ts';
import { runtimeContract } from '../src/contracts/runtime.contract.ts';
import { buildTestClinicImage, type BuiltTestImage } from '../src/test-image.ts';

let built: BuiltTestImage | undefined;

beforeAll(async () => {
  const tag = `atelier-platform-int-clinic:${randomUUID().slice(0, 8)}`;
  built = await buildTestClinicImage(tag, '0.1.0-int');
});

afterAll(async () => {
  await built?.remove();
});

runtimeContract('docker (real)', () => {
  if (built === undefined) throw new Error('test image was not built');
  const namespace = `ap-int-${randomUUID().slice(0, 8)}`;
  const runtime = dockerRuntime({ namespace });
  return {
    runtime,
    image: built.tag,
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

appConsoleContract('docker exec (real)', async () => {
  if (built === undefined) throw new Error('test image was not built');
  const namespace = `ap-int-exec-${randomUUID().slice(0, 8)}`;
  const runtime = dockerRuntime({ namespace });
  const appConsole = containerExecAppConsole({
    binary: 'docker',
    namespace,
    clock: realPorts(tmpdir()).clock,
  });
  const staged = await runtime.stageService({
    env: 'candidate',
    app: 'clinic',
    version: '0.1.0-int',
    image: built.tag,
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
