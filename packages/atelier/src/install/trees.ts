// The files the kit owns in a repository: one tree per selected provider, in that provider's
// format, and the bundled guard. Each tree carries the NOTICE.md rows and licence texts for the
// files it copies.

import type { Files } from '../ports.ts';
import { GUARD_PATH, readKitFile, readKitText, type Catalog } from '../kit/catalog.ts';
import { carryNotices, type Copied } from '../kit/notice.ts';
import { PROVIDER_TREES, PROVIDERS, type Provider } from '../kit/providers.ts';
import { asHostToolMap, HOST_TOOLS_PATH, toAntigravityAgent } from './agents.ts';

/** A file the kit owns, at a path relative to the repository root. */
export interface OwnedFile {
  /** Path relative to the repository root, with `/`. */
  readonly path: string;
  /** The content. */
  readonly data: Uint8Array;
}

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
 * Builds every file the kit owns for the selected providers and their skills.
 * - Claude Code: a plugin (`.claude-plugin/plugin.json`, `skills/`, `agents/`).
 * - Antigravity: a workspace plugin, with agents in its own tool names.
 * - Codex: the skill folders only, below `.codex/skills/atelier/`. Codex has no agent files.
 * @param files The file system.
 * @param catalog The kit.
 * @param skillsBy Skill names to install, by selected provider.
 * @returns The files, sorted by path.
 */
export function ownedFiles(
  files: Files,
  catalog: Catalog,
  skillsBy: Readonly<Partial<Record<Provider, readonly string[]>>>,
): OwnedFile[] {
  const kit = catalog.kit;
  const out: OwnedFile[] = [
    { path: GUARD_PATH, data: readKitFile(files, kit, GUARD_PATH) },
    ...licenceFiles(files, catalog, '.atelier', { files: [], bundled: [GUARD_SOURCES] }),
  ];
  const license = readKitFile(files, kit, 'LICENSE');
  for (const provider of PROVIDERS) {
    const skills = skillsBy[provider];
    if (skills === undefined) continue;
    const base = PROVIDER_TREES[provider];
    const skillFiles = catalog.skills
      .filter((skill) => skills.includes(skill.name))
      .flatMap((skill) => skill.files);
    const agents = provider === 'codex' ? [] : catalog.agents;
    for (const path of skillFiles) {
      // Codex reads the skill folders themselves, so they sit right below its tree.
      const target = provider === 'codex' ? path.replace(/^skills\//, '') : path;
      out.push({ path: `${base}/${target}`, data: readKitFile(files, kit, path) });
    }
    if (provider === 'claude') {
      const path = '.claude-plugin/plugin.json';
      out.push({ path: `${base}/${path}`, data: readKitFile(files, kit, path) });
    }
    if (provider === 'antigravity') {
      const manifest = {
        name: catalog.plugin.name,
        version: kit.version,
        description: catalog.plugin.description,
      };
      out.push({
        path: `${base}/.antigravity-plugin/plugin.json`,
        data: utf8(`${JSON.stringify(manifest, null, 2)}\n`),
      });
      const map = asHostToolMap(JSON.parse(readKitText(files, kit, HOST_TOOLS_PATH)));
      if (map === undefined) throw new Error(`${HOST_TOOLS_PATH} has the wrong shape`);
      for (const path of agents) {
        out.push({
          path: `${base}/${path}`,
          data: utf8(toAntigravityAgent(readKitText(files, kit, path), map)),
        });
      }
    } else {
      for (const path of agents)
        out.push({ path: `${base}/${path}`, data: readKitFile(files, kit, path) });
    }
    out.push({ path: `${base}/LICENSE`, data: license });
    out.push(
      ...licenceFiles(files, catalog, base, { files: [...skillFiles, ...agents], bundled: [] }),
    );
  }
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
