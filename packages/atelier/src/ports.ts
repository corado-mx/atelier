// What the CLI needs from the machine. Commands see only these ports; adapters.ts holds the real
// ones and test/src/fakes holds an in-memory fake for each.

/** One entry in a folder. */
export interface DirEntry {
  /** The entry's name, without its folder. */
  readonly name: string;
  /** Whether it is a folder. */
  readonly isDir: boolean;
}

/** The file system. Every path is absolute. */
export interface Files {
  /**
   * Reads a file.
   * @param path Absolute path.
   * @returns The bytes, or undefined when there is no such file.
   */
  read(path: string): Uint8Array | undefined;
  /**
   * Lists a folder.
   * @param path Absolute path.
   * @returns The entries sorted by name, or an empty list when there is no such folder.
   */
  list(path: string): DirEntry[];
  /**
   * Tells whether a file or folder exists.
   * @param path Absolute path.
   * @returns True when it exists.
   */
  exists(path: string): boolean;
  /**
   * Finds why a path is unsafe to write or remove: outside the root, or below a symbolic link.
   * @param path Absolute path.
   * @param root The folder the path must be inside.
   * @returns A reason, or undefined when the path is safe.
   */
  unsafe(path: string, root: string): string | undefined;
  /**
   * Writes a file, creating its folders. Throws, writing nothing, when the path is unsafe.
   * @param path Absolute path.
   * @param data The content.
   * @param root The folder the path must be inside, with no symbolic link below it.
   */
  write(path: string, data: Uint8Array | string, root: string): void;
  /**
   * Removes a file, then each parent folder below `root` that is left empty. Throws, removing
   * nothing, when the path is unsafe.
   * @param path Absolute path of the file.
   * @param root The folder the path must be inside; it is never removed.
   */
  remove(path: string, root: string): void;
}

/** The result of running a program. */
interface RunResult {
  /** Exit code, or null when the program did not exit normally. */
  readonly status: number | null;
  /** Standard output. */
  readonly stdout: string;
  /** Set when the program could not start or timed out, such as `spawn claude ENOENT`. */
  readonly error: string | undefined;
}

/** Programs on the machine, run without a shell. */
export interface Programs {
  /**
   * Runs a program found on PATH, from a neutral folder, never from the repository, so a program
   * planted in the repository cannot run in its place.
   * @param program Program name, such as `claude`.
   * @param args Fixed arguments; never text from the repository.
   * @returns What happened.
   */
  run(program: string, args: readonly string[]): RunResult;
}

/** Everything a command can reach. */
export interface Ports {
  /** The file system. */
  readonly files: Files;
  /** Programs on the machine. */
  readonly programs: Programs;
}
