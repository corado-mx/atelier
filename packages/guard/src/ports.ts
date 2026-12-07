// What the guard needs from the machine. The real adapters are in adapters.ts; tests use fakes.

/** The result of running a program. */
export interface RunResult {
  /** Exit code, or null when the program did not exit normally. */
  readonly status: number | null;
  /** Standard output. */
  readonly stdout: string;
  /** Standard error. */
  readonly stderr: string;
  /** Set when the program could not start or timed out, such as `spawn git ENOENT`. */
  readonly error: string | undefined;
}

/** How to run a program. */
export interface RunOptions {
  /** Working folder. */
  readonly cwd: string;
  /** Time limit in milliseconds. */
  readonly timeoutMs: number;
  /** Text for standard input. */
  readonly input?: string;
}

/** The machine, as the guard sees it. */
export interface Ports {
  /**
   * Runs a program without a shell.
   * @param program Program name or path.
   * @param args Arguments.
   * @param options Working folder, time limit and input.
   * @returns What happened.
   */
  run(program: string, args: readonly string[], options: RunOptions): RunResult;
  /**
   * Reads a text file.
   * @param path Absolute path.
   * @returns The text, or undefined when the file cannot be read.
   */
  readText(path: string): string | undefined;
  /**
   * Tells whether a path exists.
   * @param path Absolute path.
   * @returns True when it exists.
   */
  exists(path: string): boolean;
  /**
   * Reads the clock.
   * @returns Milliseconds since the epoch.
   */
  now(): number;
  /** Environment variables of the hook process. */
  readonly env: Readonly<Record<string, string | undefined>>;
}

/**
 * Wraps ports so every program they run shares one deadline: each run gets at most the time
 * left, and a run after the deadline fails without starting. A host that kills a slow hook
 * prints nothing, which Antigravity reads as allow, so the guard must answer first.
 * @param ports The machine.
 * @param budgetMs Time all runs together may take, in milliseconds.
 * @returns Ports that keep the deadline.
 */
export function withDeadline(ports: Ports, budgetMs: number): Ports {
  const at = ports.now() + budgetMs;
  return {
    ...ports,
    run(program: string, args: readonly string[], options: RunOptions): RunResult {
      const left = at - ports.now();
      if (left <= 0) {
        return {
          status: null,
          stdout: '',
          stderr: '',
          error: `the guard's ${String(budgetMs / 1000)}-second budget for this call ran out before ${program} could run`,
        };
      }
      return ports.run(program, args, { ...options, timeoutMs: Math.min(options.timeoutMs, left) });
    },
  };
}

/** Thrown when a check cannot run, such as git missing. Deny rules turn it into a deny. */
export class GuardError extends Error {
  /** The error's name, for messages. */
  override readonly name = 'GuardError';
}

/**
 * Runs a program and throws when it could not start or timed out.
 * @param ports The machine.
 * @param program Program name.
 * @param args Arguments.
 * @param options Working folder, time limit and input.
 * @returns The result, which may still have a non-zero exit code.
 * @throws {GuardError} When the program could not start or timed out.
 */
export function mustRun(
  ports: Ports,
  program: string,
  args: readonly string[],
  options: RunOptions,
): RunResult {
  const result = ports.run(program, args, options);
  if (result.error !== undefined) throw new GuardError(`${program} did not run: ${result.error}`);
  return result;
}
