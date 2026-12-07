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
   * Writes a file, creating its folders.
   * @param path Absolute path.
   * @param data The content.
   */
  write(path: string, data: Uint8Array | string): void;
  /**
   * Removes a file, then each parent folder up to `stop` that is left empty.
   * @param path Absolute path of the file.
   * @param stop The folder where removal of empty parents stops; it is never removed.
   */
  remove(path: string, stop: string): void;
}

/** Everything a command can reach. */
export interface Ports {
  /** The file system. */
  readonly files: Files;
}
