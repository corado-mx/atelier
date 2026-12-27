// In-memory fake for the `Runtime` port supporting zero-downtime staging/promotion and timeouts,
// verified by the shared `runtimeContract` suite.

import { isValidEnvName } from '../../../src/domain.ts';
import type {
  DatabaseHandle,
  RunningService,
  RunTaskSpec,
  Runtime,
  StartServiceSpec,
  TaskResult,
} from '../../../src/ports.ts';

/** Recorded one-shot task invocation. */
interface RecordedTask {
  readonly spec: RunTaskSpec;
  readonly result: TaskResult;
}

/** In-memory fake `Runtime` with inspection and failure injection helpers. */
export interface FakeRuntime extends Runtime {
  readonly tasks: RecordedTask[];
  readonly started: StartServiceSpec[];
  readonly stopped: string[];
  readonly databases: Map<string, DatabaseHandle>;
  readonly resetDbs: string[];
  /** Sets a custom handler for `runTask`. */
  setTaskHandler(handler: (spec: RunTaskSpec) => TaskResult): void;
  /** Causes the next `stageService` call to throw `message`. */
  failNextStart(message: string): void;
  /** Marks an environment's active service as stopped (without removing it). */
  crashService(env: string): void;
  /** Reads the environment variables passed when staging `env`'s active service. */
  varsFor(env: string): Readonly<Record<string, string>> | undefined;
}

/**
 * Creates a fresh in-memory `FakeRuntime`.
 * @returns The fake runtime.
 */
export function fakeRuntime(): FakeRuntime {
  const active = new Map<string, RunningService>();
  const staged = new Map<string, RunningService>();
  const databases = new Map<string, DatabaseHandle>();
  const containerVars = new Map<string, Readonly<Record<string, string>>>();
  const tasks: RecordedTask[] = [];
  const started: StartServiceSpec[] = [];
  const stopped: string[] = [];
  const resetDbs: string[] = [];
  let seq = 0;
  let nextStartError: string | undefined;
  let taskHandler: (spec: RunTaskSpec) => TaskResult = () => ({
    exitCode: 0,
    timedOut: false,
  });

  const ensureDatabase = (env: string): Promise<DatabaseHandle> => {
    if (!isValidEnvName(env)) {
      return Promise.reject(new Error(`invalid environment name "${env}"`));
    }
    const existing = databases.get(env);
    if (existing !== undefined) return Promise.resolve(existing);
    seq += 1;
    const dbName = `atelier_${env.replaceAll('-', '_')}`;
    const name = `fake-platform-${env}-db`;
    const handle: DatabaseHandle = {
      containerId: `fake-db-${String(seq)}`,
      name,
      network: `fake-platform-${env}-net`,
      database: dbName,
      url: `postgres://postgres@${name}:5432/${dbName}`,
    };
    databases.set(env, handle);
    return Promise.resolve(handle);
  };

  return {
    kind: 'fake',
    tasks,
    started,
    stopped,
    databases,
    resetDbs,
    setTaskHandler(handler) {
      taskHandler = handler;
    },
    failNextStart(message) {
      nextStartError = message;
    },
    crashService(env) {
      const existing = active.get(env);
      if (existing !== undefined) {
        active.set(env, { ...existing, running: false });
      }
    },
    varsFor(env) {
      const svc = active.get(env);
      return svc === undefined ? undefined : containerVars.get(svc.containerId);
    },
    runTask(spec) {
      const result = taskHandler(spec);
      tasks.push({ spec, result });
      return Promise.resolve(result);
    },
    stageService(spec) {
      if (!isValidEnvName(spec.env)) {
        return Promise.reject(new Error(`invalid environment name "${spec.env}"`));
      }
      if (nextStartError !== undefined) {
        const message = nextStartError;
        nextStartError = undefined;
        return Promise.reject(new Error(message));
      }
      seq += 1;
      const hostPort = 40_000 + seq;
      const containerId = `fake-ctr-${String(seq)}`;
      const service: RunningService = {
        containerId,
        name: `fake-platform-${spec.env}-stage-${String(seq)}`,
        env: spec.env,
        app: spec.app,
        image: spec.image,
        imageId: `sha256:fake-${spec.image}`,
        running: true,
        url: `http://127.0.0.1:${String(hostPort)}`,
        labels: {
          ...spec.labels,
          'atelier.platform.managed': 'true',
          'atelier.platform.namespace': 'fake-platform',
          'atelier.platform.env': spec.env,
          'atelier.platform.app': spec.app,
          'atelier.platform.version': spec.version,
          'atelier.platform.image': spec.image,
        },
      };
      staged.set(containerId, service);
      containerVars.set(containerId, { ...spec.vars });
      started.push(spec);
      return Promise.resolve(service);
    },
    promoteService(env, stagedContainerId) {
      if (!isValidEnvName(env)) {
        return Promise.reject(new Error(`invalid environment name "${env}"`));
      }
      const candidate = staged.get(stagedContainerId);
      if (candidate === undefined || candidate.env !== env) {
        return Promise.reject(new Error(`staged container "${stagedContainerId}" not found`));
      }
      staged.delete(stagedContainerId);
      const promoted: RunningService = {
        ...candidate,
        name: `fake-platform-${env}`,
      };
      active.set(env, promoted);
      return Promise.resolve(promoted);
    },
    removeContainer(containerId, env) {
      if (!isValidEnvName(env)) {
        return Promise.reject(new Error(`invalid environment name "${env}"`));
      }
      staged.delete(containerId);
      containerVars.delete(containerId);
      return Promise.resolve();
    },
    stopService(env) {
      if (!isValidEnvName(env)) {
        return Promise.reject(new Error(`invalid environment name "${env}"`));
      }
      const existing = active.get(env);
      if (existing !== undefined) {
        active.delete(env);
        containerVars.delete(existing.containerId);
      }
      stopped.push(env);
      return Promise.resolve();
    },
    inspectService(env) {
      if (!isValidEnvName(env)) {
        return Promise.reject(new Error(`invalid environment name "${env}"`));
      }
      return Promise.resolve(active.get(env));
    },
    listServices() {
      const list = [...active.values()].sort((a, b) =>
        a.env < b.env ? -1 : a.env > b.env ? 1 : 0,
      );
      return Promise.resolve(list);
    },
    ensureDatabase,
    async resetDatabase(env) {
      const handle = await ensureDatabase(env);
      resetDbs.push(env);
      return handle;
    },
    stopDatabase(env) {
      if (!isValidEnvName(env)) {
        return Promise.reject(new Error(`invalid environment name "${env}"`));
      }
      databases.delete(env);
      return Promise.resolve();
    },
  };
}
