// Shared contract suite for the `AppConsole` port. Run against the fake in unit tests and real
// container exec in integration tests.

import { describe, expect, it } from 'vitest';
import type { AppConsole, AppConsoleTarget } from '../../../src/ports.ts';

/** Subject provided to each `AppConsole` contract test. */
export interface AppConsoleSubject {
  /** Adapter under test. */
  readonly appConsole: AppConsole;
  /** Running container target that accepts `feature:set`. */
  readonly target: AppConsoleTarget;
  /** Flag name configured to fail when toggled. */
  readonly failingFlag: string;
  /** Removes any started containers. */
  readonly cleanup: () => Promise<void>;
}

/**
 * Runs the shared `AppConsole` contract suite against an adapter.
 * @param name Human-readable adapter label.
 * @param make Factory producing a fresh subject.
 */
export function appConsoleContract(
  name: string,
  make: () => Promise<AppConsoleSubject> | AppConsoleSubject,
): void {
  describe(`AppConsole contract: ${name}`, () => {
    /** Runs a test body with guaranteed cleanup. */
    const withSubject = async (
      body: (subject: AppConsoleSubject) => Promise<void>,
    ): Promise<void> => {
      const subject = await make();
      try {
        await body(subject);
      } finally {
        await subject.cleanup();
      }
    };

    it('flips a feature flag on and off and returns a non-empty audit line', async () => {
      await withSubject(async ({ appConsole, target }) => {
        const on = await appConsole.setFlag(target, 'appointment-reminders', 'on');
        expect(on.name).toBe('appointment-reminders');
        expect(on.state).toBe('on');
        expect(on.audit.length).toBeGreaterThan(0);
        expect(on.audit).toContain('appointment-reminders');

        const off = await appConsole.setFlag(target, 'appointment-reminders', 'off');
        expect(off.name).toBe('appointment-reminders');
        expect(off.state).toBe('off');
        expect(off.audit).toContain('off');
      });
    });

    it('rejects when the target container does not exist or the command fails', async () => {
      await withSubject(async ({ appConsole, target, failingFlag }) => {
        await expect(
          appConsole.setFlag(
            { ...target, containerId: 'nonexistent-container-id-0000' },
            'appointment-reminders',
            'on',
          ),
        ).rejects.toThrow();

        await expect(appConsole.setFlag(target, failingFlag, 'on')).rejects.toThrow();
      });
    });
  });
}
