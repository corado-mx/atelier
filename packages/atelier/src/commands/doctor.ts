// `atelier doctor`: checks the providers the lock selects, and only those: their host versions,
// that the committed guard and its registrations match this kit version byte for byte, the
// installed skill files, and the repository type against the installed profile. Read-only; `--dry-run` changes nothing. A
// committed repository is untrusted input: any change to a kit entry is a failure.

import { join } from 'node:path';
import { MIN_CLAUDE_CODE_VERSION } from '../../../guard/src/registrations.ts';
import type { Command, Context, Outcome } from '../cli/command.ts';
import { printable, type Notice } from '../cli/notice.ts';
import { isObject } from '../json.ts';
import { readCatalog } from '../kit/catalog.ts';
import { resolveSelection, type Profile } from '../kit/profiles.ts';
import { PROVIDER_NAMES, PROVIDER_TREES, PROVIDERS, type Provider } from '../kit/providers.ts';
import { detectRepoType } from '../kit/repo-type.ts';
import {
  ANTIGRAVITY_GROUP,
  compareVersions,
  GUARD_FILE,
  LOCK_PATH,
  sha256,
  SHARED_FILES,
  type Lock,
  type LockedEntry,
} from '../lock.ts';
import { plannedEntries } from '../install/entries.ts';
import { findEntry, lockedOf } from '../install/merge.ts';
import { readLock } from '../install/plan.ts';
import { ownedFiles } from '../install/trees.ts';
import { workspacePackages } from '../install/workspace.ts';

/** One check's verdict. */
type Status = 'pass' | 'warn' | 'fail';

/** One check. */
interface Check {
  /** Stable id, such as `guard-bundle`. */
  readonly id: string;
  /** The verdict. */
  readonly status: Status;
  /** One line for people. */
  readonly message: string;
}

/** Whether the kit is in this clone. */
type Installed = 'installed' | 'not-installed' | 'other-version' | 'no-lock';

/** What `doctor` reports. */
interface DoctorData {
  /** This CLI's kit version. */
  readonly version: string;
  /** The kit state in this clone. */
  readonly installed: Installed;
  /** The lock's version, or null without a lock. */
  readonly lockVersion: string | null;
  /** The installed profile, or null. */
  readonly profile: Profile | null;
  /** The repository type found from its files, or null. */
  readonly detected: Profile | null;
  /** The skills the lock selects, by provider. */
  readonly providers: Readonly<Partial<Record<Provider, readonly string[]>>>;
  /** Versions of the selected providers' programs, or null when a program is not found. */
  readonly hosts: Readonly<Partial<Record<Provider, string | null>>>;
  /** Every check, in order. */
  readonly checks: readonly Check[];
}

/** Each provider's program, for its version. */
const PROGRAMS: Readonly<Record<Provider, string>> = {
  claude: 'claude',
  antigravity: 'agy',
  codex: 'codex',
};

/**
 * Lists the folders that hold only kit files for some providers; anything else in them fails.
 * @param providers The selected providers.
 * @returns Folders relative to the root.
 */
function kitFolders(providers: readonly Provider[]): string[] {
  return ['.atelier', ...providers.map((provider) => PROVIDER_TREES[provider])];
}

/** Claude Code's local settings, which override the committed ones in the same folder. */
const LOCAL_SETTINGS = '.claude/settings.local.json';

/** Codex's project config, which can turn its hooks off. */
const CODEX_CONFIG = '.codex/config.toml';

/** Paths listed in one message, at most. */
const LIST_LIMIT = 10;

/**
 * Lists paths for a message, cut at a limit.
 * @param paths The paths.
 * @returns The list.
 */
function list(paths: readonly string[]): string {
  const shown = paths.slice(0, LIST_LIMIT).join(', ');
  return paths.length > LIST_LIMIT
    ? `${shown} and ${String(paths.length - LIST_LIMIT)} more`
    : shown;
}

/**
 * Builds a passing or failing check.
 * @param id The check id.
 * @param failures What failed; empty to pass.
 * @param pass The message when nothing failed.
 * @returns The check.
 */
function verdict(id: string, failures: readonly string[], pass: string): Check {
  return failures.length === 0
    ? { id, status: 'pass', message: pass }
    : { id, status: 'fail', message: failures.join('; ') };
}

/**
 * Reads a host's version from its `--version` output.
 * @param ctx What the command can reach.
 * @param program The host's program.
 * @returns The x.y.z version, or null when the program is missing or prints none.
 */
function hostVersion(ctx: Context, program: string): string | null {
  const result = ctx.ports.programs.run(program, ['--version']);
  if (result.error !== undefined || result.status !== 0) return null;
  return /\b(\d+\.\d+\.\d+)\b/.exec(result.stdout)?.[1] ?? null;
}

/**
 * Checks the selected providers' programs: present, and for Claude Code at least the version the
 * guard registrations need. Codex and Antigravity have no minimum yet.
 * @param ctx What the command can reach.
 * @param providers The selected providers.
 * @returns The versions found and the checks.
 */
function hostChecks(
  ctx: Context,
  providers: readonly Provider[],
): { hosts: Partial<Record<Provider, string | null>>; checks: Check[] } {
  const hosts: Partial<Record<Provider, string | null>> = {};
  const checks: Check[] = [];
  for (const provider of providers) {
    const version = hostVersion(ctx, PROGRAMS[provider]);
    hosts[provider] = version;
    const name = PROVIDER_NAMES[provider];
    if (version === null) {
      checks.push({
        id: provider,
        status: 'warn',
        message: `${name} (${PROGRAMS[provider]}) not found on PATH`,
      });
    } else if (provider === 'claude' && compareVersions(version, MIN_CLAUDE_CODE_VERSION) < 0) {
      checks.push({
        id: provider,
        status: 'fail',
        message: `${name} ${version} is older than ${MIN_CLAUDE_CODE_VERSION}, which the guard registrations need`,
      });
    } else {
      checks.push({ id: provider, status: 'pass', message: `${name} ${version}` });
    }
  }
  if (providers.includes('codex')) {
    checks.push({
      id: 'codex-hook-trust',
      status: 'warn',
      message:
        'Codex runs the hooks in .codex/hooks.json only after someone trusts them with /hooks; doctor cannot see that',
    });
  }
  return { hosts, checks };
}

/**
 * Reads a repository file as text.
 * @param ctx What the command can reach.
 * @param path Path relative to the root.
 * @returns The text, or undefined when missing.
 */
function readText(ctx: Context, path: string): string | undefined {
  const data = ctx.ports.files.read(join(ctx.cwd, path));
  return data === undefined ? undefined : new TextDecoder().decode(data);
}

/**
 * Lists every file below a repository folder.
 * @param ctx What the command can reach.
 * @param dir A folder relative to the root.
 * @returns Paths relative to the root, with `/`.
 */
function walk(ctx: Context, dir: string): string[] {
  return ctx.ports.files.list(join(ctx.cwd, dir)).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    return entry.isDir ? walk(ctx, path) : [path];
  });
}

/**
 * Lists the paths doctor reads for the selected providers, so a symbolic link among them is found
 * before any read.
 * @param ctx What the command can reach.
 * @param providers The selected providers.
 * @param packages Workspace package folders.
 * @returns Paths relative to the root.
 */
function readPaths(
  ctx: Context,
  providers: readonly Provider[],
  packages: readonly string[],
): string[] {
  const folders = kitFolders(providers);
  const claude = providers.includes('claude');
  return [
    ...folders.map((folder) => `${folder}/x`),
    // Every entry in the kit folders, so a file that is a link (such as the guard) is found too.
    ...folders.flatMap((folder) => walk(ctx, folder)),
    SHARED_FILES.gitignore,
    ...(claude ? [SHARED_FILES.claudeSettings, LOCAL_SETTINGS] : []),
    ...(providers.includes('antigravity') ? [SHARED_FILES.antigravityHooks] : []),
    ...(providers.includes('codex') ? [SHARED_FILES.codexHooks] : []),
    ...(claude
      ? packages.flatMap((dir) => [
          `${dir}/${SHARED_FILES.claudeSettings}`,
          `${dir}/${LOCAL_SETTINGS}`,
        ])
      : []),
  ];
}

/**
 * Checks the selection and the kit files against this kit version: the lock's skills, the
 * committed guard byte for byte, and the plugin trees, which a fresh clone lacks until install.
 * @param ctx What the command can reach.
 * @param lock The lock.
 * @returns The checks and whether the skills are installed.
 */
function fileChecks(
  ctx: Context,
  lock: Lock,
  providers: readonly Provider[],
): { checks: Check[]; installed: Installed } {
  const catalog = readCatalog(ctx.ports.files, ctx.kit);
  const checks: Check[] = [];
  const selection: string[] = [];
  const skillsBy: Partial<Record<Provider, readonly string[]>> = {};
  for (const provider of providers) {
    const chosen = lock.providers[provider];
    if (chosen === undefined) continue;
    const resolved = resolveSelection(catalog.skills, { profile: lock.profile, ...chosen });
    selection.push(...resolved.refusals.map((r) => `${PROVIDER_NAMES[provider]}: ${r.message}`));
    if (resolved.skills.join() !== [...chosen.skills].sort().join()) {
      selection.push(
        `${LOCK_PATH} lists ${PROVIDER_NAMES[provider]} skills its profile and choices do not select; run install`,
      );
    }
    skillsBy[provider] = resolved.skills;
  }
  const count = Object.values(skillsBy).reduce((sum, skills) => sum + skills.length, 0);
  checks.push(verdict('selection', [...new Set(selection)], `${String(count)} skills selected`));
  const expected = ownedFiles(ctx.ports.files, catalog, skillsBy);
  const trees = providers.map((provider) => `${PROVIDER_TREES[provider]}/`);
  /** Tells whether a path is inside a host tree. */
  const inTree = (path: string): boolean => trees.some((base) => path.startsWith(base));
  /** Tells whether a repository file differs from the kit's copy. */
  const differs = (file: { path: string; data: Uint8Array }): boolean => {
    const current = ctx.ports.files.read(join(ctx.cwd, file.path));
    return current === undefined || sha256(current) !== sha256(file.data);
  };
  const committed = expected.filter((file) => !inTree(file.path)).filter(differs);
  checks.push(
    verdict(
      'guard-bundle',
      committed.length === 0
        ? []
        : [
            `${list(committed.map((f) => f.path))} differ from atelier ${ctx.kit.version}; run install`,
          ],
      `the committed guard matches atelier ${ctx.kit.version} byte for byte`,
    ),
  );
  const lockDrift = expected.filter((file) => lock.files[file.path] !== sha256(file.data));
  const extra = Object.keys(lock.files).filter((path) => !expected.some((f) => f.path === path));
  if (lockDrift.length > 0 || extra.length > 0) {
    checks.push({
      id: 'lock-files',
      status: 'fail',
      message: `${LOCK_PATH} does not list this kit's files for its selection; run install`,
    });
  }
  const known = new Set(expected.map((file) => file.path));
  const unexpected = kitFolders(providers)
    .flatMap((folder) => walk(ctx, folder))
    .filter((path) => !known.has(path));
  const pluginHooks = unexpected.filter((path) => /(^|\/)hooks(\/hooks)?\.json$/.test(path));
  checks.push(
    verdict(
      'kit-folders',
      unexpected.length === 0
        ? []
        : [
            `files the kit did not write: ${list(unexpected)}${pluginHooks.length > 0 ? '; a hooks file in a kit folder registers hooks the guard does not control' : ''}`,
          ],
      'the kit folders hold only kit files',
    ),
  );
  const installedFiles = expected.filter((file) => inTree(file.path));
  const missing = installedFiles.filter(
    (file) => !ctx.ports.files.exists(join(ctx.cwd, file.path)),
  );
  if (missing.length > 0 && missing.length === installedFiles.length) {
    checks.push({
      id: 'skill-files',
      status: 'warn',
      message: `the skills are not installed in this clone; run npx @corado-mx/atelier@${lock.version} install`,
    });
    return { checks, installed: 'not-installed' };
  }
  const edited = installedFiles.filter((file) => !missing.includes(file) && differs(file));
  const problems = [
    ...(missing.length > 0 ? [`missing: ${list(missing.map((f) => f.path))}`] : []),
    ...(edited.length > 0 ? [`edited by hand: ${list(edited.map((f) => f.path))}`] : []),
  ];
  checks.push(
    verdict(
      'skill-files',
      problems,
      `${String(count)} skills installed for ${providers.map((p) => PROVIDER_NAMES[p]).join(', ')}`,
    ),
  );
  return { checks, installed: 'installed' };
}

/**
 * Tells whether two records name the same entry: place and value.
 * @param a A record.
 * @param b Another record.
 * @returns True when they match.
 */
function sameEntry(a: LockedEntry, b: LockedEntry): boolean {
  return (
    a.file === b.file && a.key === b.key && a.hash === b.hash && a.at.join('\0') === b.at.join('\0')
  );
}

/**
 * Reads a JSON value as a list.
 * @param value A parsed value.
 * @returns Its items, or an empty list when it is not an array.
 */
function listOf(value: unknown): unknown[] {
  return isList(value) ? [...value] : [];
}

/**
 * Tells whether a parsed value is an array.
 * @param value A parsed value.
 * @returns True for an array.
 */
function isList(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

/** The top-level keys Codex accepts in `.codex/hooks.json`. */
const CODEX_HOOKS_KEYS = new Set(['description', 'hooks']);

/** Codex's feature keys that switch its hooks, the current one and the old alias. */
const CODEX_HOOK_FEATURES = '(?:hooks|codex_hooks)';

/**
 * Tells whether a Codex `config.toml` turns hooks off: `hooks = false` under `[features]`,
 * `features.hooks = false` at the top, or `features = { hooks = false }`, with either key name.
 * @param text The file's text.
 * @returns True when the file turns Codex hooks off.
 */
function codexHooksOff(text: string): boolean {
  const key = `["']?${CODEX_HOOK_FEATURES}["']?\\s*=\\s*false\\b`;
  const inTable = new RegExp(`^${key}`);
  const dotted = new RegExp(`^["']?features["']?\\s*\\.\\s*${key}`);
  const inline = new RegExp(`^["']?features["']?\\s*=\\s*\\{(?:[^}]*[,\\s])?\\s*${key}`);
  let table = '';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const header = /^\[([^[\]]+)\]/.exec(line);
    if (header?.[1] !== undefined) {
      table = header[1].replaceAll(/["'\s]/g, '');
      continue;
    }
    if (table === 'features' && inTable.test(line)) return true;
    if (table === '' && (dotted.test(line) || inline.test(line))) return true;
  }
  return false;
}

/**
 * Finds hooks that run the guard beyond the kit's own, and settings that turn hooks off.
 * @param path The settings file.
 * @param doc Its parsed content.
 * @param planned How many kit entries this file should hold.
 * @returns Problems, one line each.
 */
function hookTampering(path: string, doc: unknown, planned: number): string[] {
  if (!isObject(doc)) return [];
  const problems: string[] = [];
  const claude = path.endsWith(SHARED_FILES.claudeSettings) || path.endsWith(LOCAL_SETTINGS);
  if (claude || path === SHARED_FILES.codexHooks) {
    if (claude && doc['disableAllHooks'] === true) problems.push(`${path} sets disableAllHooks`);
    if (!claude) {
      // Codex refuses the whole file, and so loads none of its hooks, over a key it does not know.
      const unknown = Object.keys(doc).filter((key) => !CODEX_HOOKS_KEYS.has(key));
      if (unknown.length > 0) {
        problems.push(
          `${path} has ${unknown.map((key) => `"${key}"`).join(', ')}, which Codex refuses, so it loads no hooks`,
        );
      }
    }
    const hooks = doc['hooks'];
    const groups: unknown[] = isObject(hooks) ? Object.values(hooks).flatMap(listOf) : [];
    const guarded = groups.filter((group) => JSON.stringify(group).includes(GUARD_FILE)).length;
    if (guarded > planned) {
      problems.push(`${path} has ${String(guarded - planned)} more hook groups that run the guard`);
    }
  }
  if (path === SHARED_FILES.antigravityHooks) {
    const others = Object.entries(doc).filter(
      ([key, value]) => key !== ANTIGRAVITY_GROUP && JSON.stringify(value).includes(GUARD_FILE),
    );
    if (others.length > 0) {
      problems.push(`${path} runs the guard from ${others.map(([key]) => key).join(', ')} too`);
    }
  }
  return problems;
}

/**
 * Checks that every hook, MCP and ignore entry this version registers is in its file, unchanged,
 * in the root and in every workspace package; that the lock records exactly those; and that no
 * settings file turns hooks off or runs the guard in a way the kit did not write.
 * @param ctx What the command can reach.
 * @param lock The lock.
 * @param packages Workspace package folders.
 * @param providers The selected providers.
 * @returns The checks.
 */
function entryChecks(
  ctx: Context,
  lock: Lock,
  packages: readonly string[],
  providers: readonly Provider[],
): Check[] {
  const planned = plannedEntries(lock.profile, packages, providers).map(lockedOf);
  const locals = providers.includes('claude')
    ? [LOCAL_SETTINGS, ...packages.map((dir) => `${dir}/${LOCAL_SETTINGS}`)]
    : [];
  const files = [
    ...new Set([...planned, ...lock.entries].map((entry) => entry.file)),
    ...locals.filter((path) => ctx.ports.files.exists(join(ctx.cwd, path))),
  ];
  const unreadable: string[] = [];
  const problems: string[] = [];
  const tampering: string[] = [];
  for (const file of files) {
    const text = readText(ctx, file);
    let doc: unknown;
    if (text !== undefined && file.endsWith('.json')) {
      try {
        doc = JSON.parse(text);
      } catch {
        unreadable.push(`${file} is not valid JSON; fix it by hand`);
        continue;
      }
    }
    const mine = planned.filter((entry) => entry.file === file);
    for (const entry of mine) {
      const found = findEntry(text, entry);
      const where = [...entry.at, ...(entry.key === undefined ? [] : [entry.key])].join('.');
      if (found === 'other') problems.push(`${file} "${where}" was changed`);
      else if (found === 'missing')
        problems.push(`${file} lacks a kit entry${where === '' ? '' : ` in "${where}"`}`);
    }
    tampering.push(...hookTampering(file, doc, mine.length));
  }
  if (providers.includes('codex')) {
    // Codex reads `.codex/config.toml` in every folder from the root down to where it runs, so
    // every folder between the root and a package counts, such as `packages/` itself.
    const folders = new Set(['']);
    for (const dir of packages) {
      const parts = dir.split('/');
      parts.forEach((_, i) => folders.add(parts.slice(0, i + 1).join('/')));
    }
    for (const dir of [...folders].sort()) {
      const file = dir === '' ? CODEX_CONFIG : `${dir}/${CODEX_CONFIG}`;
      const text = readText(ctx, file);
      if (text !== undefined && codexHooksOff(text)) {
        tampering.push(`${file} turns Codex hooks off in [features]`);
      }
    }
  }
  const unrecorded = planned.filter((entry) => !lock.entries.some((e) => sameEntry(e, entry)));
  const stale = lock.entries.filter((entry) => !planned.some((p) => sameEntry(p, entry)));
  const lockProblems = [
    ...(unrecorded.length > 0
      ? [`${LOCK_PATH} does not record ${String(unrecorded.length)} kit entries`]
      : []),
    ...(stale.length > 0
      ? [`${LOCK_PATH} records ${String(stale.length)} entries this version does not write`]
      : []),
  ];
  const checks = [
    verdict('shared-files', unreadable, 'every shared file the kit merges into reads'),
    verdict(
      'registrations',
      problems.length === 0 ? [] : [`${list(problems)}; run install`],
      'hooks and ignore lines are registered and unchanged',
    ),
    verdict(
      'lock-entries',
      lockProblems.length === 0 ? [] : [`${lockProblems.join('; ')}; run install`],
      `${LOCK_PATH} records every kit entry`,
    ),
    verdict('hook-tampering', tampering, 'no settings file turns hooks off or adds guard hooks'),
  ];
  return checks;
}

/**
 * Turns checks into the outcome.
 * @param data The report.
 * @returns The outcome: failed checks are refusals, warnings are warnings.
 */
function outcome(data: DoctorData): Outcome<DoctorData> {
  /** Lists the checks with one status as notices. */
  const notices = (status: Status): Notice[] =>
    data.checks.filter((c) => c.status === status).map((c) => ({ code: c.id, message: c.message }));
  const refusals = notices('fail');
  return { ok: refusals.length === 0, data, refusals, warnings: notices('warn') };
}

/** Doctor takes no input beyond the common flags. */
type NoInput = Readonly<Record<string, never>>;

/** The doctor command. */
export const doctor: Command<NoInput, DoctorData> = {
  name: 'doctor',
  summary: 'check the installed kit, the guard, the hosts and the repository type',
  flags: [],
  parse() {
    return { input: {}, refusals: [] };
  },
  preflight(_input, ctx) {
    const atRoot = ctx.ports.files.exists(join(ctx.cwd, '.git'));
    return Promise.resolve(
      atRoot
        ? []
        : [{ code: 'not-repo-root', message: 'run doctor at the root of a git repository' }],
    );
  },
  run(_input, ctx) {
    const detected = detectRepoType(ctx.ports.files, ctx.cwd);
    const checks: Check[] = [];
    /** Builds the outcome when doctor stops before it knows the providers. */
    const early = (check: Check): Promise<Outcome<DoctorData>> =>
      Promise.resolve(
        outcome({
          version: ctx.kit.version,
          detected,
          installed: 'no-lock',
          lockVersion: null,
          profile: null,
          providers: {},
          hosts: {},
          checks: [check],
        }),
      );
    const lockLink = ctx.ports.files.unsafe(join(ctx.cwd, LOCK_PATH), ctx.cwd);
    if (lockLink !== undefined) {
      return early({
        id: 'unsafe-path',
        status: 'fail',
        message: `${lockLink}; doctor reads nothing through a link`,
      });
    }
    const lock = readLock(ctx);
    if (lock === undefined || 'code' in lock) {
      return early({
        id: 'lock',
        status: 'fail',
        message: lock === undefined ? `no ${LOCK_PATH}; run install` : lock.message,
      });
    }
    const providers = PROVIDERS.filter((p) => lock.providers[p] !== undefined);
    const hosts = hostChecks(ctx, providers);
    checks.push(...hosts.checks);
    const data = {
      version: ctx.kit.version,
      detected,
      lockVersion: lock.version,
      profile: lock.profile,
      providers: Object.fromEntries(providers.map((p) => [p, lock.providers[p]?.skills ?? []])),
      hosts: hosts.hosts,
    };
    if (lock.version !== ctx.kit.version) {
      checks.push({
        id: 'lock',
        status: 'fail',
        message: `${LOCK_PATH} pins atelier ${lock.version}; run npx @corado-mx/atelier@${lock.version} doctor`,
      });
      return Promise.resolve(outcome({ ...data, installed: 'other-version', checks }));
    }
    const packages = workspacePackages(ctx.ports.files, ctx.cwd);
    const linked = readPaths(ctx, providers, packages).flatMap((path) => {
      const reason = ctx.ports.files.unsafe(join(ctx.cwd, path), ctx.cwd);
      return reason === undefined ? [] : [reason];
    });
    if (linked.length > 0) {
      checks.push({
        id: 'unsafe-path',
        status: 'fail',
        message: `${[...new Set(linked)].join('; ')}; doctor reads nothing through a link`,
      });
      return Promise.resolve(outcome({ ...data, installed: 'installed', checks }));
    }
    checks.push({
      id: 'lock',
      status: 'pass',
      message: `${LOCK_PATH} pins atelier ${lock.version}`,
    });
    const files = fileChecks(ctx, lock, providers);
    checks.push(...files.checks, ...entryChecks(ctx, lock, packages, providers));
    if (detected !== lock.profile) {
      checks.push({
        id: 'repo-type',
        status: 'warn',
        message:
          detected === null
            ? `no repository type detected; the lock names ${lock.profile ?? 'none'}`
            : `this looks like ${detected}, but the lock names ${lock.profile ?? 'none'}; pick one with install --profile`,
      });
    }
    return Promise.resolve(outcome({ ...data, installed: files.installed, checks }));
  },
  print({ data }) {
    const mark: Record<Status, string> = { pass: 'ok  ', warn: 'warn', fail: 'FAIL' };
    const lines = [
      `atelier ${data.version}: ${data.installed}, profile ${data.profile ?? 'none'}`,
      ...PROVIDERS.flatMap((p) => {
        const skills = data.providers[p];
        return skills === undefined
          ? []
          : [`${PROVIDER_NAMES[p]}: ${String(skills.length)} skills`];
      }),
      ...data.checks.map((check) => `${mark[check.status]} ${check.id}: ${check.message}`),
    ];
    // Messages carry paths from the repository: escape them so none can rewrite a line.
    return `${lines.map(printable).join('\n')}\n`;
  },
};
