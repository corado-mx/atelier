// Detects a repository's type from its files, to pick a profile when none is given.

import { join } from 'node:path';
import type { Files } from '../ports.ts';
import type { Profile } from './profiles.ts';

/** How deep the search for OpenTofu files goes below `infra/`. */
const MAX_DEPTH = 6;

/**
 * Tells whether a folder, or one below it, holds an OpenTofu or Terraform file.
 * @param files The file system.
 * @param dir Absolute folder path.
 * @param depth Levels left to search below this folder.
 * @returns True when a `.tf` file is found.
 */
function hasTofu(files: Files, dir: string, depth: number): boolean {
  return files.list(dir).some((entry) => {
    if (!entry.isDir) return entry.name.endsWith('.tf');
    const skip = entry.name.startsWith('.') || entry.name === 'node_modules';
    return depth > 0 && !skip && hasTofu(files, join(dir, entry.name), depth - 1);
  });
}

/**
 * Detects the repository type.
 * - OpenTofu files at the root, or anywhere below `infra/`: `platform` with a `package.json`, else `ops`.
 * - A `pyproject.toml` and no `package.json`: `app-python`.
 * - A `package.json`: `app-ts`.
 * @param files The file system.
 * @param root The repository root.
 * @returns The profile, or null when nothing matches.
 */
export function detectRepoType(files: Files, root: string): Profile | null {
  const node = files.exists(join(root, 'package.json'));
  if (hasTofu(files, root, 0) || hasTofu(files, join(root, 'infra'), MAX_DEPTH))
    return node ? 'platform' : 'ops';
  if (files.exists(join(root, 'pyproject.toml')) && !node) return 'app-python';
  return node ? 'app-ts' : null;
}
