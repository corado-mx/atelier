// The entries the kit merges into shared files, for the selected providers only: hook
// registrations (built by the guard package, so a rule's tools and events are registered in one
// place) and the `.gitignore` lines that keep the installed skills out of git. MCP servers are up
// to engineers; the kit adds none.

// The guard package is private and unversioned, so `pnpm pack` cannot rewrite a workspace
// dependency on it. The bundle inlines these builders, so a source import is enough.
import { antigravityHooks, claudeHooks, codexHooks } from '../../../guard/src/registrations.ts';
import type { Profile } from '../kit/profiles.ts';
import { ignoreLine, PROVIDERS, type Provider } from '../kit/providers.ts';
import { SHARED_FILES } from '../lock.ts';
import type { Entry, Json } from './merge.ts';

/** Guard profiles, in the guard's own names. */
type GuardProfiles = NonNullable<Parameters<typeof claudeHooks>[1]>;

/** The guard rules each profile adds beyond the core. `ops` has none of its own yet. */
const GUARD_PROFILES: Readonly<Record<Profile, GuardProfiles>> = {
  platform: ['platform'],
  'app-ts': ['app-ts'],
  'app-python': ['app-python'],
  ops: [],
};

/**
 * Builds Claude Code settings entries: one array item per hook group.
 * @param file The settings file.
 * @param guardPath The guard path as Claude Code expands it.
 * @param profiles Guard profiles beyond the core.
 * @returns The entries.
 */
function claudeEntries(file: string, guardPath: string, profiles: GuardProfiles): Entry[] {
  return hookItems(file, claudeHooks(guardPath, profiles).hooks);
}

/**
 * Turns a `hooks` object into one array item entry per hook group.
 * @param file The settings file.
 * @param hooks Matcher groups by event.
 * @returns The entries.
 */
function hookItems(file: string, hooks: Readonly<Record<string, readonly unknown[]>>): Entry[] {
  return Object.entries(hooks).flatMap(([event, groups]) =>
    groups.map((group): Entry => ({
      kind: 'json-item',
      file,
      at: ['hooks', event],
      value: asJson(group),
    })),
  );
}

/**
 * Narrows a plain value (an object, array or primitive) to the JSON type.
 * @param value The value.
 * @returns The value.
 */
function asJson(value: unknown): Json {
  if (value === null || typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(asJson);
  if (typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, asJson(item)]));
  }
  return null;
}

/**
 * Builds every entry the kit merges for the selected providers.
 * @param profile The installed profile, or null for the core only.
 * @param packages Monorepo package folders, relative to the root.
 * @param providers The selected providers.
 * @returns The entries, in the order they are written.
 */
export function plannedEntries(
  profile: Profile | null,
  packages: readonly string[],
  providers: readonly Provider[],
): Entry[] {
  const guard = profile === null ? [] : GUARD_PROFILES[profile];
  const entries: Entry[] = [];
  if (providers.includes('claude')) {
    entries.push(
      ...claudeEntries(
        SHARED_FILES.claudeSettings,
        '${CLAUDE_PROJECT_DIR}/.atelier/guard.mjs',
        guard,
      ),
    );
    // Claude Code reads settings only in the folder a session starts in, so each package gets its own.
    for (const dir of packages) {
      const up = '../'.repeat(dir.split('/').length);
      entries.push(
        ...claudeEntries(
          `${dir}/.claude/settings.json`,
          `\${CLAUDE_PROJECT_DIR}/${up}.atelier/guard.mjs`,
          guard,
        ),
      );
    }
  }
  if (providers.includes('antigravity')) {
    for (const [key, value] of Object.entries(antigravityHooks('.atelier/guard.mjs', guard))) {
      entries.push({
        kind: 'json-key',
        file: SHARED_FILES.antigravityHooks,
        at: [],
        key,
        value: asJson(value),
      });
    }
  }
  // Codex reads `.codex/` from every folder up to the git root, so one file serves each package.
  if (providers.includes('codex'))
    entries.push(...hookItems(SHARED_FILES.codexHooks, codexHooks(guard).hooks));
  for (const provider of PROVIDERS.filter((p) => providers.includes(p))) {
    entries.push({ kind: 'line', file: SHARED_FILES.gitignore, value: ignoreLine(provider) });
  }
  return entries;
}
