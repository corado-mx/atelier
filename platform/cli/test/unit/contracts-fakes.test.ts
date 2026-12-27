import { describe, expect, it } from 'vitest';
import {
  containerExecAppConsole,
  dockerRuntime,
  podmanRuntime,
} from '../../src/adapters/oci-runtime.ts';
import type { ProcessRunner } from '../../src/adapters/process.ts';
import { bwsSecretsProvider } from '../../src/adapters/secrets.ts';
import { appConsoleContract } from '../src/contracts/app-console.contract.ts';
import { eventSinkContract } from '../src/contracts/event-sink.contract.ts';
import { httpProbeContract } from '../src/contracts/probe.contract.ts';
import { runtimeContract } from '../src/contracts/runtime.contract.ts';
import { secretsProviderContract } from '../src/contracts/secrets.contract.ts';
import { stateStoreContract } from '../src/contracts/state.contract.ts';
import { fakeAppConsole } from '../src/fakes/app-console.ts';
import { fakeEventSink } from '../src/fakes/event-sink.ts';
import { ociSimulator } from '../src/fakes/oci-daemon.ts';
import { fakeRuntime } from '../src/fakes/runtime.ts';
import {
  fakeClock,
  fakeHttpProbe,
  fakeSecretsProvider,
  fakeStateStore,
} from '../src/fakes/support.ts';

runtimeContract('fake', () => {
  const runtime = fakeRuntime();
  runtime.setTaskHandler((spec) => ({
    exitCode: spec.vars['FAIL_MIGRATE'] === '1' ? 1 : 0,
    timedOut: false,
  }));
  return {
    runtime,
    image: 'clinic@sha256:1111111111111111111111111111111111111111111111111111111111111111',
    okTaskCommand: ['clinic', 'migrate', '--force'],
    failTaskCommand: ['clinic', 'migrate', '--force'],
    cleanup: () => Promise.resolve(),
  };
});

runtimeContract('docker (oci runner)', () => {
  const sim = ociSimulator('docker');
  return {
    runtime: dockerRuntime({ namespace: 'test-docker', runner: sim }),
    image: 'clinic@sha256:2222222222222222222222222222222222222222222222222222222222222222',
    okTaskCommand: ['clinic', 'migrate', '--force'],
    failTaskCommand: ['clinic', 'migrate', '--force'],
    cleanup: () => Promise.resolve(),
  };
});

runtimeContract('podman (oci runner)', () => {
  const sim = ociSimulator('podman');
  return {
    runtime: podmanRuntime({ namespace: 'test-podman', runner: sim }),
    image: 'clinic@sha256:3333333333333333333333333333333333333333333333333333333333333333',
    okTaskCommand: ['clinic', 'migrate', '--force'],
    failTaskCommand: ['clinic', 'migrate', '--force'],
    cleanup: () => Promise.resolve(),
  };
});

appConsoleContract('fake', async () => {
  const runtime = fakeRuntime();
  const clock = fakeClock();
  const appConsole = fakeAppConsole(runtime, clock);
  appConsole.failFlag('broken-flag', 'simulated flag error');
  const staged = await runtime.stageService({
    env: 'candidate',
    app: 'clinic',
    version: '0.1.0',
    image: 'clinic@sha256:1111111111111111111111111111111111111111111111111111111111111111',
    port: 8080,
    vars: {},
  });
  const service = await runtime.promoteService('candidate', staged.containerId);
  return {
    appConsole,
    target: { containerId: service.containerId, app: 'clinic', env: 'candidate' },
    failingFlag: 'broken-flag',
    cleanup: () => Promise.resolve(),
  };
});

appConsoleContract('podman exec (oci runner)', async () => {
  const sim = ociSimulator('podman');
  const runtime = podmanRuntime({ namespace: 'test-podman-exec', runner: sim });
  const appConsole = containerExecAppConsole({
    binary: 'podman',
    namespace: 'test-podman-exec',
    clock: fakeClock(),
    runner: sim,
  });
  const staged = await runtime.stageService({
    env: 'candidate',
    app: 'clinic',
    version: '0.1.0',
    image: 'clinic@sha256:3333333333333333333333333333333333333333333333333333333333333333',
    port: 8080,
    vars: {},
  });
  const service = await runtime.promoteService('candidate', staged.containerId);
  return {
    appConsole,
    target: { containerId: service.containerId, app: 'clinic', env: 'candidate' },
    failingFlag: 'broken-flag',
    cleanup: () => Promise.resolve(),
  };
});

eventSinkContract('fake', () => {
  const sink = fakeEventSink();
  return {
    sink,
    injectRawLine: (env, line) => {
      sink.injectRawLine(env, line);
    },
    cleanup: () => undefined,
  };
});

secretsProviderContract('fake', () => ({
  provider: fakeSecretsProvider({ DATABASE_URL: 'postgres://fake/clinic' }, ['candidate']),
  expectedValue: 'postgres://fake/clinic',
}));

secretsProviderContract('bws (runner seam)', () => {
  const runner: ProcessRunner = {
    run() {
      return Promise.resolve({
        exitCode: 0,
        stdout: JSON.stringify({ DATABASE_URL: 'postgres://from-bws/clinic' }),
        stderr: '',
      });
    },
  };
  return {
    provider: bwsSecretsProvider({
      runner,
      env: { BWS_ACCESS_TOKEN: 'bws-test-token' },
      allowedEnvs: ['candidate'],
    }),
    expectedValue: 'postgres://from-bws/clinic',
  };
});

httpProbeContract('fake', () => {
  const probe = fakeHttpProbe();
  probe.respond('/ok', [200]);
  probe.respond('/flaky', [503, 503, 200]);
  probe.respond('/redirect', [302]);
  return {
    probe,
    baseUrl: 'http://127.0.0.1:40001',
    cleanup: () => undefined,
  };
});

stateStoreContract('fake', () => ({
  store: fakeStateStore({ '/repo/manifest.json': 'hello-manifest' }),
  existingFile: '/repo/manifest.json',
  missingFile: '/repo/absent.json',
  cleanup: () => undefined,
}));

describe('OCI runtime secret forwarding', () => {
  it.each(['docker', 'podman'] as const)(
    '%s passes secret values via child env (-e KEY), never in argv or labels',
    async (binary) => {
      const sim = ociSimulator(binary);
      const runtime =
        binary === 'docker'
          ? dockerRuntime({ namespace: 'sec-test', runner: sim })
          : podmanRuntime({ namespace: 'sec-test', runner: sim });
      const secret = 'TOP_SECRET_VALUE_NEVER_IN_ARGV_999';
      const staged = await runtime.stageService({
        env: 'candidate',
        app: 'clinic',
        version: '0.1.0',
        image: 'clinic@sha256:4444444444444444444444444444444444444444444444444444444444444444',
        port: 8080,
        vars: { DATABASE_URL: secret, APP_ENV: 'candidate' },
      });
      await runtime.promoteService('candidate', staged.containerId);
      for (const call of sim.calls) {
        expect(call.args.join(' ')).not.toContain(secret);
      }
      expect(sim.containerEnv('sec-test-candidate')?.['DATABASE_URL']).toBe(secret);
    },
  );
});
