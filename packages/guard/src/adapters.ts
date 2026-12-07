// The real machine behind the ports: child processes and the file system.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import type { Ports, RunOptions, RunResult } from './ports.ts';

/** Output kept from a program, so a noisy one cannot exhaust memory. */
const MAX_OUTPUT = 4 * 1024 * 1024;

/**
 * Builds ports for the real machine.
 * @param env Environment variables of the hook process.
 * @returns The ports.
 */
export function realPorts(env: Readonly<Record<string, string | undefined>>): Ports {
  return {
    env,
    run(program: string, args: readonly string[], options: RunOptions): RunResult {
      const result = spawnSync(program, args, {
        cwd: options.cwd,
        encoding: 'utf8',
        timeout: options.timeoutMs,
        // SIGKILL, because a child that ignores SIGTERM would outlive the deadline.
        killSignal: 'SIGKILL',
        input: options.input ?? '',
        maxBuffer: MAX_OUTPUT,
        windowsHide: true,
      });
      return {
        status: result.status,
        stdout: result.stdout,
        stderr: result.stderr,
        error: result.error === undefined ? undefined : result.error.message,
      };
    },
    readText(path: string): string | undefined {
      try {
        return readFileSync(path, 'utf8');
      } catch {
        return undefined;
      }
    },
    exists(path: string): boolean {
      return existsSync(path);
    },
    now(): number {
      return Date.now();
    },
  };
}
