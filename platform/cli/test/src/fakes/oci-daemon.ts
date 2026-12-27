// In-process OCI CLI simulator (`ProcessRunner`) for testing both `dockerRuntime` and
// `podmanRuntime` (and `containerExecAppConsole`) against the shared contract suites, supporting
// `run`, `inspect`, `rename`, `rm`, `ps`, `exec`, ownership labels, and secret non-leakage checks.

import type { ProcessRunner } from '../../../src/adapters/process.ts';

type ProcessOptions = Parameters<ProcessRunner['run']>[2];
type ProcessResult = Awaited<ReturnType<ProcessRunner['run']>>;

/** Recorded CLI invocation. */
interface RecordedInvocation {
  readonly file: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>> | undefined;
}

/** Internal container record tracked by the OCI CLI simulator. */
interface SimContainer {
  readonly id: string;
  name: string;
  readonly image: string;
  readonly imageId: string;
  readonly port: string;
  readonly hostPort: string;
  readonly labels: Record<string, string>;
  readonly env: Record<string, string>;
  readonly running: boolean;
}

/** Simulated OCI daemon implementing `ProcessRunner`. */
export interface OciSimulator extends ProcessRunner {
  readonly calls: RecordedInvocation[];
  /** Reads the resolved environment map inside a running container by name. */
  containerEnv(name: string): Readonly<Record<string, string>> | undefined;
}

/**
 * Creates a simulated Docker/Podman CLI `ProcessRunner`.
 * @param expectedBinary Expected CLI binary (`docker` or `podman`).
 * @returns The simulator.
 */
export function ociSimulator(expectedBinary: 'docker' | 'podman'): OciSimulator {
  const containers = new Map<string, SimContainer>();
  const networks = new Map<string, Record<string, string>>();
  const calls: RecordedInvocation[] = [];
  let seq = 0;

  /** Finds a container by name or container ID. */
  const findContainer = (ref: string): SimContainer | undefined => {
    const byName = containers.get(ref);
    if (byName !== undefined) return byName;
    for (const ctr of containers.values()) {
      if (ctr.id === ref) return ctr;
    }
    return undefined;
  };

  /** Handles `run` subcommand (both `--rm` one-shot tasks and `-d` detached services). */
  const handleRun = (args: readonly string[], options?: ProcessOptions): ProcessResult => {
    let detached = false;
    let name = '';
    let containerPort = '8080';
    const labels: Record<string, string> = {};
    const forwardedEnv: Record<string, string> = {};
    let idx = 1;
    while (idx < args.length) {
      const arg = args[idx];
      if (arg === undefined) break;
      if (arg === '--rm') {
        idx += 1;
        continue;
      }
      if (arg === '-d') {
        detached = true;
        idx += 1;
        continue;
      }
      if (arg === '--name') {
        name = args[idx + 1] ?? '';
        idx += 2;
        continue;
      }
      if (arg === '--network') {
        idx += 2;
        continue;
      }
      if (arg === '-p') {
        const spec = args[idx + 1] ?? '';
        containerPort = spec.split(':').at(-1) ?? '8080';
        idx += 2;
        continue;
      }
      if (arg === '--label') {
        const pair = args[idx + 1] ?? '';
        const eq = pair.indexOf('=');
        if (eq !== -1) labels[pair.slice(0, eq)] = pair.slice(eq + 1);
        idx += 2;
        continue;
      }
      if (arg === '-e') {
        const spec = args[idx + 1] ?? '';
        const eq = spec.indexOf('=');
        if (eq !== -1) {
          forwardedEnv[spec.slice(0, eq)] = spec.slice(eq + 1);
        } else if (options?.env?.[spec] !== undefined) {
          forwardedEnv[spec] = options.env[spec];
        }
        idx += 2;
        continue;
      }
      break;
    }
    const image = args[idx] ?? '';
    const cmd = args.slice(idx + 1);
    if (!detached) {
      if (cmd.includes('fail-task') || forwardedEnv['FAIL_MIGRATE'] === '1') {
        return { exitCode: 1, stdout: '', stderr: 'simulated task failure\n', timedOut: false };
      }
      return {
        exitCode: 0,
        stdout: `ran ${cmd.join(' ')} on ${image}\n`,
        stderr: '',
        timedOut: false,
      };
    }
    seq += 1;
    const id = `${expectedBinary}-sim-${String(seq).padStart(4, '0')}`;
    const hostPort = String(41_000 + seq);
    containers.set(name, {
      id,
      name,
      image,
      imageId: `sha256:sim-${image}`,
      port: containerPort,
      hostPort,
      labels,
      env: forwardedEnv,
      running: true,
    });
    return { exitCode: 0, stdout: `${id}\n`, stderr: '', timedOut: false };
  };

  return {
    calls,
    containerEnv(name) {
      return containers.get(name)?.env;
    },
    run(file, args, options) {
      calls.push({ file, args: [...args], env: options?.env });
      if (file !== expectedBinary) {
        return Promise.resolve({
          exitCode: 127,
          stdout: '',
          stderr: `unexpected binary "${file}", expected "${expectedBinary}"`,
          timedOut: false,
        });
      }
      let cmdArgs = args;
      if (expectedBinary === 'docker' && args[0] === '--context') {
        if (args[1] !== 'default') {
          return Promise.resolve({
            exitCode: 1,
            stdout: '',
            stderr: `unexpected docker context "${String(args[1])}"`,
            timedOut: false,
          });
        }
        cmdArgs = args.slice(2);
      }
      const sub = cmdArgs[0];
      if (sub === 'network') {
        const netAction = cmdArgs[1];
        if (netAction === 'inspect') {
          const netName = cmdArgs[2] ?? '';
          const netLabels = networks.get(netName);
          if (netLabels === undefined) {
            return Promise.resolve({
              exitCode: 1,
              stdout: '[]',
              stderr: `No such network: ${netName}`,
              timedOut: false,
            });
          }
          return Promise.resolve({
            exitCode: 0,
            stdout: JSON.stringify([{ Name: netName, Labels: netLabels }]),
            stderr: '',
            timedOut: false,
          });
        }
        if (netAction === 'create') {
          const netLabels: Record<string, string> = {};
          let netName = '';
          let i = 2;
          while (i < cmdArgs.length) {
            if (cmdArgs[i] === '--label') {
              const pair = cmdArgs[i + 1] ?? '';
              const eq = pair.indexOf('=');
              if (eq !== -1) netLabels[pair.slice(0, eq)] = pair.slice(eq + 1);
              i += 2;
              continue;
            }
            netName = cmdArgs[i] ?? '';
            i += 1;
          }
          networks.set(netName, netLabels);
          return Promise.resolve({
            exitCode: 0,
            stdout: `${netName}\n`,
            stderr: '',
            timedOut: false,
          });
        }
        if (netAction === 'rm') {
          const netName = cmdArgs[2] ?? '';
          networks.delete(netName);
          return Promise.resolve({
            exitCode: 0,
            stdout: `${netName}\n`,
            stderr: '',
            timedOut: false,
          });
        }
      }
      if (sub === 'start') {
        const target = cmdArgs[1] ?? '';
        const ctr = findContainer(target);
        if (ctr === undefined) {
          return Promise.resolve({
            exitCode: 1,
            stdout: '',
            stderr: `No such container: ${target}`,
            timedOut: false,
          });
        }
        return Promise.resolve({ exitCode: 0, stdout: `${ctr.id}\n`, stderr: '', timedOut: false });
      }
      if (sub === 'run') return Promise.resolve(handleRun(cmdArgs, options));
      if (sub === 'rm') {
        const target = cmdArgs.at(-1) ?? '';
        const ctr = findContainer(target);
        if (ctr === undefined) {
          return Promise.resolve({
            exitCode: 1,
            stdout: '',
            stderr: `No such container: ${target}`,
            timedOut: false,
          });
        }
        containers.delete(ctr.name);
        return Promise.resolve({
          exitCode: 0,
          stdout: `${ctr.name}\n`,
          stderr: '',
          timedOut: false,
        });
      }
      if (sub === 'rename') {
        const oldRef = cmdArgs[1] ?? '';
        const newName = cmdArgs[2] ?? '';
        const ctr = findContainer(oldRef);
        if (ctr === undefined) {
          return Promise.resolve({
            exitCode: 1,
            stdout: '',
            stderr: `No such container: ${oldRef}`,
            timedOut: false,
          });
        }
        containers.delete(ctr.name);
        ctr.name = newName;
        containers.set(newName, ctr);
        return Promise.resolve({ exitCode: 0, stdout: '', stderr: '', timedOut: false });
      }
      if (sub === 'inspect') {
        const target = cmdArgs[1] ?? '';
        const ctr = findContainer(target);
        if (ctr === undefined) {
          return Promise.resolve({
            exitCode: 1,
            stdout: '[]',
            stderr: `No such object: ${target}`,
            timedOut: false,
          });
        }
        const payload = [
          {
            Id: ctr.id,
            Name: `/${ctr.name}`,
            Image: ctr.imageId,
            State: { Running: ctr.running },
            Config: { Image: ctr.image, Labels: ctr.labels },
            NetworkSettings: {
              Ports: {
                [`${ctr.port}/tcp`]: [{ HostIp: '127.0.0.1', HostPort: ctr.hostPort }],
              },
            },
          },
        ];
        return Promise.resolve({
          exitCode: 0,
          stdout: JSON.stringify(payload),
          stderr: '',
          timedOut: false,
        });
      }
      if (sub === 'ps') {
        const labelFilters: [string, string][] = [];
        for (let i = 0; i < cmdArgs.length; i += 1) {
          if (cmdArgs[i] === '--filter') {
            const raw = cmdArgs[i + 1] ?? '';
            if (raw.startsWith('label=')) {
              const pair = raw.slice('label='.length);
              const eq = pair.indexOf('=');
              if (eq !== -1) labelFilters.push([pair.slice(0, eq), pair.slice(eq + 1)]);
            }
          }
        }
        const matched = [...containers.values()]
          .filter((ctr) => labelFilters.every(([k, v]) => ctr.labels[k] === v))
          .map((ctr) => ctr.name);
        return Promise.resolve({
          exitCode: 0,
          stdout: matched.length > 0 ? `${matched.join('\n')}\n` : '',
          stderr: '',
          timedOut: false,
        });
      }
      if (sub === 'exec') {
        const containerId = cmdArgs[1] ?? '';
        const app = cmdArgs[2] ?? '';
        const action = cmdArgs[3] ?? '';
        const flagName = cmdArgs[4] ?? '';
        const state = cmdArgs[5] ?? '';
        const ctr = findContainer(containerId);
        if (ctr === undefined || !ctr.running) {
          return Promise.resolve({
            exitCode: 1,
            stdout: '',
            stderr: `Error: container ${containerId} is not running`,
            timedOut: false,
          });
        }
        if (app === 'pg_isready') {
          return Promise.resolve({
            exitCode: 0,
            stdout: 'accepting connections\n',
            stderr: '',
            timedOut: false,
          });
        }
        if (app === 'psql') {
          return Promise.resolve({ exitCode: 0, stdout: 'OK\n', stderr: '', timedOut: false });
        }
        if (action !== 'feature:set' || flagName === 'broken-flag') {
          return Promise.resolve({
            exitCode: 1,
            stdout: '',
            stderr: `unknown flag ${flagName}`,
            timedOut: false,
          });
        }
        const json = JSON.stringify({
          flag: flagName,
          state,
          audit: `2026-12-26T18:00:00.000Z app=${app} flag=${flagName} state=${state}`,
        });
        return Promise.resolve({ exitCode: 0, stdout: `${json}\n`, stderr: '', timedOut: false });
      }
      return Promise.resolve({
        exitCode: 1,
        stdout: '',
        stderr: `unsupported subcommand: ${String(sub)}`,
        timedOut: false,
      });
    },
  };
}
