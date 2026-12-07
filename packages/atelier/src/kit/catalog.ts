// The kit this CLI ships, read from its folder. In the published package the folder is `kit/`,
// copied from the repository at build time; in tests it is the repository root. Both have the
// same layout: `skills/`, `agents/`, `.claude-plugin/plugin.json`, `NOTICE.md`, `LICENSE`,
// `LICENSES/` and `.atelier/guard.mjs`.

import { join } from 'node:path';
import type { Files } from '../ports.ts';
import { readSkillSet, type SkillEntry } from './profiles.ts';

/** Where the kit lives and which version it is. */
export interface Kit {
  /** Absolute path of the kit folder. */
  readonly root: string;
  /** The CLI's own version, which is the kit version. */
  readonly version: string;
}

/** A skill and its files. */
interface CatalogSkill extends SkillEntry {
  /** Paths relative to the kit root, sorted. */
  readonly files: readonly string[];
}

/** The plugin manifest's fields that every host's manifest repeats. */
interface PluginManifest {
  /** The plugin name, `atelier`. */
  readonly name: string;
  /** One line on the kit. */
  readonly description: string;
}

/** What the kit holds. */
export interface Catalog {
  /** The kit. */
  readonly kit: Kit;
  /** Every skill, sorted by name. */
  readonly skills: readonly CatalogSkill[];
  /** Agent files, relative to the kit root. */
  readonly agents: readonly string[];
  /** The Claude Code plugin manifest. */
  readonly plugin: PluginManifest;
  /** Licence ids with a text in `LICENSES/`, such as `Apache-2.0`. */
  readonly licenses: readonly string[];
}

/** The bundled guard, relative to the kit root and the repository root alike. */
export const GUARD_PATH = '.atelier/guard.mjs';

/** Thrown when the kit folder is broken: a packaging bug, not a user mistake. */
class KitError extends Error {
  /** The error's name, for messages. */
  override readonly name = 'KitError';
}

/**
 * Lists every file below a folder.
 * @param files The file system.
 * @param root The kit root.
 * @param dir A folder relative to the root.
 * @returns Paths relative to the root, with `/`, sorted.
 */
function walk(files: Files, root: string, dir: string): string[] {
  return files.list(join(root, dir)).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    return entry.isDir ? walk(files, root, path) : [path];
  });
}

/**
 * Reads a kit file.
 * @param files The file system.
 * @param kit The kit.
 * @param path Path relative to the kit root.
 * @returns The bytes.
 * @throws {KitError} When the file is missing.
 */
export function readKitFile(files: Files, kit: Kit, path: string): Uint8Array {
  const data = files.read(join(kit.root, path));
  if (data === undefined) throw new KitError(`the kit has no ${path}; the package is broken`);
  return data;
}

/**
 * Reads a kit file as text.
 * @param files The file system.
 * @param kit The kit.
 * @param path Path relative to the kit root.
 * @returns The text.
 */
export function readKitText(files: Files, kit: Kit, path: string): string {
  return new TextDecoder().decode(readKitFile(files, kit, path));
}

/**
 * Reads the kit's skills, agents, manifest and licences.
 * @param files The file system.
 * @param kit The kit.
 * @returns The catalog.
 * @throws {KitError} When a skill's profile line is wrong or a required file is missing.
 */
export function readCatalog(files: Files, kit: Kit): Catalog {
  const skills = files
    .list(join(kit.root, 'skills'))
    .filter((entry) => entry.isDir)
    .map((entry): CatalogSkill => {
      const set = readSkillSet(readKitText(files, kit, `skills/${entry.name}/SKILL.md`));
      if (typeof set === 'string') throw new KitError(`skills/${entry.name}/SKILL.md: ${set}`);
      return { name: entry.name, set, files: walk(files, kit.root, `skills/${entry.name}`) };
    });
  if (skills.length === 0) throw new KitError('the kit has no skills; the package is broken');
  const agents = walk(files, kit.root, 'agents').filter((path) => path.endsWith('.md'));
  const manifest: unknown = JSON.parse(readKitText(files, kit, '.claude-plugin/plugin.json'));
  if (
    typeof manifest !== 'object' ||
    manifest === null ||
    !('name' in manifest) ||
    !('description' in manifest) ||
    typeof manifest.name !== 'string' ||
    typeof manifest.description !== 'string'
  ) {
    throw new KitError('.claude-plugin/plugin.json has no name or description');
  }
  const licenses = files
    .list(join(kit.root, 'LICENSES'))
    .filter((entry) => !entry.isDir && entry.name.endsWith('.txt'))
    .map((entry) => entry.name.slice(0, -'.txt'.length));
  readKitFile(files, kit, GUARD_PATH);
  return {
    kit,
    skills,
    agents,
    plugin: { name: manifest.name, description: manifest.description },
    licenses,
  };
}
