// Detects a repository's type from its files, to pick a profile when none is given.

import { join } from 'node:path';
import type { Files } from '../ports.ts';
import type { Profile } from './profiles.ts';

/**
 * Tells whether a folder holds an OpenTofu or Terraform file.
 * @param files The file system.
 * @param dir Absolute folder path.
 * @returns True when a `.tf` file sits directly in it.
 */
function hasTofu(files: Files, dir: string): boolean {
  return files.list(dir).some((entry) => !entry.isDir && entry.name.endsWith('.tf'));
}

/**
 * Detects the repository type.
 * - OpenTofu files at the root or in `infra/`: `platform` with a `package.json`, else `ops`.
 * - A `pyproject.toml` and no `package.json`: `app-python`.
 * - A `package.json`: `app-ts`.
 * @param files The file system.
 * @param root The repository root.
 * @returns The profile, or null when nothing matches.
 */
export function detectRepoType(files: Files, root: string): Profile | null {
  const node = files.exists(join(root, 'package.json'));
  if (hasTofu(files, root) || hasTofu(files, join(root, 'infra'))) return node ? 'platform' : 'ops';
  if (files.exists(join(root, 'pyproject.toml')) && !node) return 'app-python';
  return node ? 'app-ts' : null;
}
