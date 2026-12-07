// The files the kit owns in a repository: one plugin tree per host, and the bundled guard. Each
// tree carries the NOTICE.md rows and licence texts for the files it copies.

import type { Files } from '../ports.ts';
import { GUARD_PATH, readKitFile, readKitText, type Catalog } from '../kit/catalog.ts';
import { carryNotices, type Copied } from '../kit/notice.ts';
import { asHostToolMap, HOST_TOOLS_PATH, toAntigravityAgent } from './agents.ts';

/** A file the kit owns, at a path relative to the repository root. */
export interface OwnedFile {
  /** Path relative to the repository root, with `/`. */
  readonly path: string;
  /** The content. */
  readonly data: Uint8Array;
}

/** Each host's plugin folder, relative to the repository root. */
export const HOST_TREES = {
  claude: '.claude/skills/atelier',
  antigravity: '.agents/plugins/atelier',
} as const;

/** Guard source folder the bundle is built from, for its NOTICE.md rows. */
const GUARD_SOURCES = 'packages/guard/';

/**
 * Encodes text.
 * @param text The text.
 * @returns UTF-8 bytes.
 */
function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/**
 * Builds the licence files for a folder.
 * @param files The file system.
 * @param catalog The kit.
 * @param base The folder, relative to the repository root.
 * @param copied What the folder holds.
 * @returns NOTICE.md and the licence texts, when any row applies.
 */
function licenceFiles(files: Files, catalog: Catalog, base: string, copied: Copied): OwnedFile[] {
  const notice = readKitText(files, catalog.kit, 'NOTICE.md');
  const carried = carryNotices(notice, copied, catalog.licenses);
  if (carried.notice === undefined) return [];
  return [
    { path: `${base}/NOTICE.md`, data: utf8(carried.notice) },
    ...carried.licenses.map((id) => ({
      path: `${base}/LICENSES/${id}.txt`,
      data: readKitFile(files, catalog.kit, `LICENSES/${id}.txt`),
    })),
  ];
}

/**
 * Builds every file the kit owns for a set of skills.
 * @param files The file system.
 * @param catalog The kit.
 * @param skills Skill names to install.
 * @returns The files, sorted by path.
 */
export function ownedFiles(files: Files, catalog: Catalog, skills: readonly string[]): OwnedFile[] {
  const kit = catalog.kit;
  const skillFiles = catalog.skills
    .filter((skill) => skills.includes(skill.name))
    .flatMap((skill) => skill.files);
  const copied: Copied = { files: [...skillFiles, ...catalog.agents], bundled: [] };
  const map = asHostToolMap(JSON.parse(readKitText(files, kit, HOST_TOOLS_PATH)));
  if (map === undefined) throw new Error(`${HOST_TOOLS_PATH} has the wrong shape`);
  const license = readKitFile(files, kit, 'LICENSE');
  const out: OwnedFile[] = [
    { path: GUARD_PATH, data: readKitFile(files, kit, GUARD_PATH) },
    ...licenceFiles(files, catalog, '.atelier', { files: [], bundled: [GUARD_SOURCES] }),
  ];
  for (const [host, base] of Object.entries(HOST_TREES)) {
    const manifest =
      host === 'claude'
        ? {
            path: '.claude-plugin/plugin.json',
            data: readKitFile(files, kit, '.claude-plugin/plugin.json'),
          }
        : {
            path: '.antigravity-plugin/plugin.json',
            data: utf8(
              `${JSON.stringify({ name: catalog.plugin.name, version: kit.version, description: catalog.plugin.description }, null, 2)}\n`,
            ),
          };
    out.push({ path: `${base}/${manifest.path}`, data: manifest.data });
    for (const path of skillFiles) {
      out.push({ path: `${base}/${path}`, data: readKitFile(files, kit, path) });
    }
    for (const path of catalog.agents) {
      const data =
        host === 'claude'
          ? readKitFile(files, kit, path)
          : utf8(toAntigravityAgent(readKitText(files, kit, path), map));
      out.push({ path: `${base}/${path}`, data });
    }
    out.push({ path: `${base}/LICENSE`, data: license });
    out.push(...licenceFiles(files, catalog, base, copied));
  }
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
