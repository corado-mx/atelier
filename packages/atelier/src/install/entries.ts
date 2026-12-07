// The entries the kit merges into shared files: hook registrations (built by the guard package,
// so a rule's tools and events are registered in one place), MCP servers, and the `.gitignore`
// lines that keep the installed skills out of git.

// The guard package is private and unversioned, so `pnpm pack` cannot rewrite a workspace
// dependency on it. The bundle inlines these builders, so a source import is enough.
import { antigravityHooks, claudeHooks } from '../../../guard/src/registrations.ts';
import type { Profile } from '../kit/profiles.ts';
import { SHARED_FILES } from '../lock.ts';
import { HOST_TREES } from './trees.ts';
import type { Entry, Json } from './merge.ts';

/** The bundled guard's file name, which marks a hook group as the kit's even after an edit. */
const GUARD_FILE = '.atelier/guard.mjs';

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
 * MCP servers the kit ships: only servers safe to start unattended, with no secret in them. Keys
 * start with `atelier-`, so they never take over a server of the user's own.
 */
const MCP_SERVERS: Readonly<Record<string, { claude: Json; antigravity: Json }>> = {
  'atelier-linear': {
    claude: { type: 'http', url: 'https://mcp.linear.app/mcp' },
    antigravity: { serverUrl: 'https://mcp.linear.app/mcp' },
  },
};

/**
 * Builds Claude Code settings entries: one array item per hook group.
 * @param file The settings file.
 * @param guardPath The guard path as Claude Code expands it.
 * @param profiles Guard profiles beyond the core.
 * @returns The entries.
 */
function claudeEntries(file: string, guardPath: string, profiles: GuardProfiles): Entry[] {
  return Object.entries(claudeHooks(guardPath, profiles).hooks).flatMap(([event, groups]) =>
    groups.map((group): Entry => ({
      kind: 'json-item',
      file,
      at: ['hooks', event],
      value: asJson(group),
      identity: GUARD_FILE,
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
 * Builds every entry the kit merges.
 * @param profile The installed profile, or null for the core only.
 * @param packages Monorepo package folders, relative to the root.
 * @returns The entries, in the order they are written.
 */
export function plannedEntries(profile: Profile | null, packages: readonly string[]): Entry[] {
  const guard = profile === null ? [] : GUARD_PROFILES[profile];
  const entries: Entry[] = [
    ...claudeEntries(
      SHARED_FILES.claudeSettings,
      '${CLAUDE_PROJECT_DIR}/.atelier/guard.mjs',
      guard,
    ),
  ];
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
  for (const [key, value] of Object.entries(antigravityHooks('.atelier/guard.mjs', guard))) {
    entries.push({
      kind: 'json-key',
      file: SHARED_FILES.antigravityHooks,
      at: [],
      key,
      value: asJson(value),
    });
  }
  for (const [key, server] of Object.entries(MCP_SERVERS)) {
    entries.push({
      kind: 'json-key',
      file: SHARED_FILES.claudeMcp,
      at: ['mcpServers'],
      key,
      value: server.claude,
    });
    entries.push({
      kind: 'json-key',
      file: SHARED_FILES.antigravityMcp,
      at: ['mcpServers'],
      key,
      value: server.antigravity,
    });
  }
  for (const base of Object.values(HOST_TREES)) {
    entries.push({ kind: 'line', file: SHARED_FILES.gitignore, value: `/${base}/` });
  }
  return entries;
}
