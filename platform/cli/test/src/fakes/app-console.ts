// In-memory fake for the `AppConsole` port, verified by the shared contract suite.

import type { FlagState } from '../../../src/domain.ts';
import type { AppConsole, AppConsoleTarget, Clock, Runtime } from '../../../src/ports.ts';

/** Recorded `setFlag` call. */
interface RecordedFlagCall {
  readonly target: AppConsoleTarget;
  readonly flag: string;
  readonly state: FlagState;
}

/** In-memory fake `AppConsole`. */
export interface FakeAppConsole extends AppConsole {
  readonly calls: RecordedFlagCall[];
  /** Fails when `setFlag` is called for the given flag name. */
  failFlag(flag: string, reason: string): void;
}

/**
 * Creates a fake `AppConsole` that verifies the target container is running in `runtime` and
 * builds audit lines strictly from validated fields.
 * @param runtime Backing runtime used to validate container liveness.
 * @param clock Clock for audit lines.
 * @returns The fake `AppConsole`.
 */
export function fakeAppConsole(runtime: Runtime, clock: Clock): FakeAppConsole {
  const calls: RecordedFlagCall[] = [];
  const failures = new Map<string, string>();

  return {
    calls,
    failFlag(flag, reason) {
      failures.set(flag, reason);
    },
    async setFlag(target, flag, state) {
      const services = await runtime.listServices();
      const running = services.find(
        (service) => service.containerId === target.containerId && service.running,
      );
      if (running === undefined) {
        throw new Error(`target container "${target.containerId}" is not running`);
      }
      const failure = failures.get(flag);
      if (failure !== undefined) {
        throw new Error(
          `console command "${target.app} feature:set ${flag} ${state}" failed: ${failure}`,
        );
      }
      calls.push({ target, flag, state });
      const audit = `${clock.now()} env=${target.env} app=${target.app} flag=${flag} state=${state}`;
      return { name: flag, state, audit };
    },
  };
}
