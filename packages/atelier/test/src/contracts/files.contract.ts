// The promises every Files adapter keeps. The unit lane runs them on the fake, the integration
// lane on the real file system, so the fake cannot drift from the real behaviour.

import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Files } from '../../../src/ports.ts';

/** A Files adapter rooted in an empty folder. */
export interface FilesSubject {
  /** The adapter. */
  readonly files: Files;
  /** An empty folder the test may write in. */
  readonly root: string;
  /** Removes everything the test wrote. */
  readonly cleanup: () => void;
}

/**
 * Runs the Files contract.
 * @param name The adapter's name.
 * @param make Builds a fresh subject.
 */
export function filesContract(name: string, make: () => FilesSubject): void {
  describe(`Files contract: ${name}`, () => {
    /** Runs a body with a fresh subject and cleans up after it. */
    const withSubject = (body: (subject: FilesSubject) => void): void => {
      const subject = make();
      try {
        body(subject);
      } finally {
        subject.cleanup();
      }
    };

    it('reads back what it wrote, creating folders', () => {
      withSubject(({ files, root }) => {
        files.write(join(root, 'a/b/c.txt'), 'hello');
        expect(new TextDecoder().decode(files.read(join(root, 'a/b/c.txt')))).toBe('hello');
        expect(files.exists(join(root, 'a/b'))).toBe(true);
      });
    });

    it('reads a missing file as undefined and lists a missing folder as empty', () => {
      withSubject(({ files, root }) => {
        expect(files.read(join(root, 'nope.txt'))).toBeUndefined();
        expect(files.list(join(root, 'nope'))).toEqual([]);
        expect(files.exists(join(root, 'nope'))).toBe(false);
      });
    });

    it('lists files and folders sorted by name', () => {
      withSubject(({ files, root }) => {
        files.write(join(root, 'b.txt'), '');
        files.write(join(root, 'a/x.txt'), '');
        expect(files.list(root)).toEqual([
          { name: 'a', isDir: true },
          { name: 'b.txt', isDir: false },
        ]);
      });
    });

    it('removes a file and the parents it leaves empty, up to the stop folder', () => {
      withSubject(({ files, root }) => {
        files.write(join(root, 'keep/x.txt'), '');
        files.write(join(root, 'keep/deep/er/y.txt'), '');
        files.remove(join(root, 'keep/deep/er/y.txt'), root);
        expect(files.exists(join(root, 'keep/deep'))).toBe(false);
        expect(files.exists(join(root, 'keep/x.txt'))).toBe(true);
        files.remove(join(root, 'keep/x.txt'), root);
        expect(files.exists(join(root, 'keep'))).toBe(false);
        expect(files.exists(root)).toBe(true);
      });
    });
  });
}
