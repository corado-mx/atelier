// Thin process execution adapter over `node:child_process.execFile` (never invokes a shell)
// with bounded timeouts.

import { execFile } from 'node:child_process';

/** Default child process timeout in milliseconds. */
const DEFAULT_TIMEOUT_MS = 60_000;

/** Options for running a child process. */
interface ProcessOptions {
  /** Environment variables for the child process. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Working directory for the child process. */
  readonly cwd?: string;
  /** Maximum runtime in milliseconds before the process is killed. */
  readonly timeoutMs?: number;
}

/** Captured output and exit code of a child process. */
interface ProcessResult {
  /** Process exit code (`0` for success, `124` for timeout). */
  readonly exitCode: number;
  /** Captured standard output. */
  readonly stdout: string;
  /** Captured standard error. */
  readonly stderr: string;
  /** True when the child process was killed after exceeding `timeoutMs`. */
  readonly timedOut?: boolean;
}

/** Injectable process execution seam for CLI-backed adapters (Docker, Podman, bws). */
export interface ProcessRunner {
  /**
   * Executes a binary with argument vector (no shell).
   * @param file Executable name or path.
   * @param args Argument vector.
   * @param options Process environment, working directory, and timeout.
   * @returns Exit code and captured output.
   */
  run(file: string, args: readonly string[], options?: ProcessOptions): Promise<ProcessResult>;
}

/**
 * Extracts a numeric exit code from an `execFile` error, if the process ran and exited.
 * @param error Error passed to `execFile` callback.
 * @returns Numeric exit code, or undefined when spawning itself failed (e.g. ENOENT).
 */
function exitCodeOf(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined;
  const code = error.code;
  return typeof code === 'number' ? code : undefined;
}

/**
 * Tells whether an `execFile` error was caused by the timeout killing the child process.
 * @param error Error passed to `execFile` callback.
 * @returns True when `error.killed === true`.
 */
function wasKilled(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'killed' in error && error.killed === true;
}

/**
 * Creates the real `ProcessRunner` using `node:child_process.execFile`.
 * @param defaultTimeoutMs Default child timeout in milliseconds (defaults to 60000).
 * @returns The real process runner.
 */
export function realProcessRunner(defaultTimeoutMs = DEFAULT_TIMEOUT_MS): ProcessRunner {
  return {
    run(file, args, options) {
      const timeout = options?.timeoutMs ?? defaultTimeoutMs;
      return new Promise<ProcessResult>((resolve, reject) => {
        execFile(
          file,
          [...args],
          {
            env: options?.env ? { ...options.env } : undefined,
            cwd: options?.cwd,
            timeout,
            maxBuffer: 10 * 1024 * 1024,
            encoding: 'utf8',
          },
          (error, stdout, stderr) => {
            if (error === null) {
              resolve({ exitCode: 0, stdout, stderr, timedOut: false });
              return;
            }
            if (wasKilled(error)) {
              resolve({
                exitCode: 124,
                stdout: '',
                stderr: `process timed out after ${String(timeout)}ms`,
                timedOut: true,
              });
              return;
            }
            const code = exitCodeOf(error);
            if (code !== undefined) {
              resolve({ exitCode: code, stdout, stderr, timedOut: false });
              return;
            }
            const wrapped = new Error(error.message, { cause: error });
            if (error.code !== undefined) Object.assign(wrapped, { code: error.code });
            reject(wrapped);
          },
        );
      });
    },
  };
}
