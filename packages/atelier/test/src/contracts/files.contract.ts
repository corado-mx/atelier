// The promises every Files adapter keeps. The unit lane runs them on the fake, the integration
// lane on the real file system, so the fake cannot drift from the real behaviour.

import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Files } from '../../../src/ports.ts';

/** A Files adapter with an empty repository folder and a folder outside it. */
export interface FilesSubject {
  /** The adapter. */
  readonly files: Files;
  /** An empty folder the test may write in. */
  readonly root: string;
  /** A folder outside `root`, for files the adapter must never touch. */
  readonly outside: string;
  /**
   * Makes `path` a symbolic link to `outside`.
   * @param path Absolute path inside `root`.
   */
  readonly link: (path: string) => void;
  /** Removes everything the test wrote. */
  readonly cleanup: () => void;
}

/**
 * Reads a file as text.
 * @param files The adapter.
 * @param path Absolute path.
 * @returns The text, or undefined.
 */
function text(files: Files, path: string): string | undefined {
  const data = files.read(path);
  return data === undefined ? undefined : new TextDecoder().decode(data);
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

    it('reads back what it wrote, creating missing parent folders', () => {
      withSubject(({ files, root }) => {
        files.write(join(root, 'a/b/c.txt'), 'hello', root);
        expect(text(files, join(root, 'a/b/c.txt'))).toBe('hello');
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
        files.write(join(root, 'b.txt'), '', root);
        files.write(join(root, 'a/x.txt'), '', root);
        expect(files.list(root)).toEqual([
          { name: 'a', isDir: true },
          { name: 'b.txt', isDir: false },
        ]);
      });
    });

    it('removes a file and the parents it leaves empty, never the root', () => {
      withSubject(({ files, root }) => {
        files.write(join(root, 'keep/x.txt'), '', root);
        files.write(join(root, 'keep/deep/er/y.txt'), '', root);
        files.remove(join(root, 'keep/deep/er/y.txt'), root);
        expect(files.exists(join(root, 'keep/deep'))).toBe(false);
        expect(files.exists(join(root, 'keep/x.txt'))).toBe(true);
        files.remove(join(root, 'keep/x.txt'), root);
        expect(files.exists(join(root, 'keep'))).toBe(false);
        expect(files.exists(root)).toBe(true);
      });
    });

    it('refuses to remove or write outside the root, before touching anything', () => {
      withSubject(({ files, root, outside }) => {
        files.write(join(outside, 'victim.txt'), 'keep', outside);
        expect(() => {
          files.remove(join(root, '..', 'outside', 'victim.txt'), root);
        }).toThrow(/not inside/);
        expect(() => {
          files.write(join(outside, 'victim.txt'), 'gone', root);
        }).toThrow(/not inside/);
        expect(() => {
          files.remove(root, root);
        }).toThrow(/not inside/);
        expect(text(files, join(outside, 'victim.txt'))).toBe('keep');
        expect(files.unsafe(join(root, '..', 'x'), root)).toMatch(/not inside/);
      });
    });

    it('refuses to write or remove through a symbolic link', () => {
      withSubject(({ files, root, outside, link }) => {
        files.write(join(outside, 'settings.json'), 'theirs', outside);
        link(join(root, '.claude'));
        expect(files.unsafe(join(root, '.claude/settings.json'), root)).toBe(
          '.claude is a symbolic link',
        );
        expect(() => {
          files.write(join(root, '.claude/settings.json'), 'mine', root);
        }).toThrow(/symbolic link/);
        expect(() => {
          files.remove(join(root, '.claude/settings.json'), root);
        }).toThrow(/symbolic link/);
        expect(text(files, join(outside, 'settings.json'))).toBe('theirs');
        expect(files.unsafe(join(root, 'plain/file.txt'), root)).toBeUndefined();
      });
    });
  });
}
