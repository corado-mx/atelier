// Reads the CLI's own version, which is the kit version, from its package manifest.

import { join } from 'node:path';
import { isObject } from '../json.ts';
import { isVersion } from '../lock.ts';
import type { Files } from '../ports.ts';

/**
 * Reads the version from `package.json` in the package folder.
 * @param files The file system.
 * @param packageRoot The package folder.
 * @returns The version.
 * @throws {Error} When the manifest is missing, unreadable or has no valid version.
 */
export function packageVersion(files: Files, packageRoot: string): string {
  const path = join(packageRoot, 'package.json');
  const data = files.read(path);
  if (data === undefined) throw new Error(`${path} is missing; the package is broken`);
  let manifest: unknown;
  try {
    manifest = JSON.parse(new TextDecoder().decode(data));
  } catch {
    throw new Error(`${path} is not valid JSON; the package is broken`);
  }
  const version = isObject(manifest) ? manifest['version'] : undefined;
  if (typeof version !== 'string' || !isVersion(version)) {
    throw new Error(`${path} has no valid version; the package is broken`);
  }
  return version;
}
