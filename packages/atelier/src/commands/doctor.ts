// `atelier doctor`: checks the host versions, the lock, that the committed guard and its
// registrations match this kit version byte for byte, the installed skill files, and the
// repository type against the installed profile. Read-only; `--dry-run` changes nothing. A
// committed repository is untrusted input: any change to a kit entry is a failure.

import { join } from 'node:path';
import { MIN_CLAUDE_CODE_VERSION } from '../../../guard/src/registrations.ts';
import type { Command, Context, Outcome } from '../cli/command.ts';
import { printable, type Notice } from '../cli/notice.ts';
import { isObject } from '../json.ts';
import { readCatalog } from '../kit/catalog.ts';
import { resolveSelection, type Profile } from '../kit/profiles.ts';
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
import { HOST_TREES, ownedFiles } from '../install/trees.ts';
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
  /** The skills the lock selects. */
  readonly skills: readonly string[];
  /** Host versions, or null when the host is not found. */
  readonly hosts: { readonly claude: string | null; readonly antigravity: string | null };
  /** Every check, in order. */
  readonly checks: readonly Check[];
  /** How headless runs load the skills. */
  readonly headless: string;
}

/** What headless runs must do, because they skip the project's plugin folder. */
const HEADLESS = `Headless runs (claude -p, CI, evals) must pass --plugin-dir ${HOST_TREES.claude} or set CLAUDE_CODE_PLUGIN_DIRS.`;

/** Folders that hold only kit files; anything else in them fails. */
const KIT_FOLDERS = ['.atelier', HOST_TREES.claude, HOST_TREES.antigravity];

/** Claude Code's local settings, which override the committed ones in the same folder. */
const LOCAL_SETTINGS = '.claude/settings.local.json';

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
 * Checks the hosts.
 * @param claude Claude Code's version, or null.
 * @param antigravity Antigravity's version, or null.
 * @returns The checks.
 */
function hostChecks(claude: string | null, antigravity: string | null): Check[] {
  const checks: Check[] = [];
  if (claude === null) {
    checks.push({ id: 'claude-code', status: 'warn', message: 'Claude Code not found on PATH' });
  } else if (compareVersions(claude, MIN_CLAUDE_CODE_VERSION) < 0) {
    checks.push({
      id: 'claude-code',
      status: 'fail',
      message: `Claude Code ${claude} is older than ${MIN_CLAUDE_CODE_VERSION}, which the guard registrations need`,
    });
  } else {
    checks.push({ id: 'claude-code', status: 'pass', message: `Claude Code ${claude}` });
  }
  checks.push(
    antigravity === null
      ? {
          id: 'antigravity',
          status: 'warn',
          message: 'the Antigravity CLI (agy) not found on PATH',
        }
      : { id: 'antigravity', status: 'pass', message: `Antigravity ${antigravity}` },
  );
  return checks;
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
 * Lists the paths doctor reads, so a symbolic link among them is found before any read.
 * @param ctx What the command can reach.
 * @param packages Workspace package folders.
 * @returns Paths relative to the root.
 */
function readPaths(ctx: Context, packages: readonly string[]): string[] {
  return [
    LOCK_PATH,
    ...KIT_FOLDERS.map((folder) => `${folder}/x`),
    // Every entry in the kit folders, so a file that is a link (such as the guard) is found too.
    ...KIT_FOLDERS.flatMap((folder) => walk(ctx, folder)),
    ...Object.values(SHARED_FILES),
    LOCAL_SETTINGS,
    ...packages.flatMap((dir) => [
      `${dir}/${SHARED_FILES.claudeSettings}`,
      `${dir}/${LOCAL_SETTINGS}`,
    ]),
  ];
}

/**
 * Checks the selection and the kit files against this kit version: the lock's skills, the
 * committed guard byte for byte, and the plugin trees, which a fresh clone lacks until install.
 * @param ctx What the command can reach.
 * @param lock The lock.
 * @returns The checks and whether the skills are installed.
 */
function fileChecks(ctx: Context, lock: Lock): { checks: Check[]; installed: Installed } {
  const catalog = readCatalog(ctx.ports.files, ctx.kit);
  const resolved = resolveSelection(catalog.skills, lock);
  const checks: Check[] = [];
  const selection = resolved.refusals.map((r) => r.message);
  if (selection.length === 0 && resolved.skills.join() !== [...lock.skills].sort().join()) {
    selection.push(`${LOCK_PATH} lists skills its profile and choices do not select; run install`);
  }
  checks.push(verdict('selection', selection, `${String(resolved.skills.length)} skills selected`));
  const expected = ownedFiles(ctx.ports.files, catalog, resolved.skills);
  const trees = Object.values(HOST_TREES).map((base) => `${base}/`);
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
  const unexpected = KIT_FOLDERS.flatMap((folder) => walk(ctx, folder)).filter(
    (path) => !known.has(path),
  );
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
      `${String(resolved.skills.length)} skills installed for both hosts`,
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
  if (path.endsWith(SHARED_FILES.claudeSettings) || path.endsWith(LOCAL_SETTINGS)) {
    if (doc['disableAllHooks'] === true) problems.push(`${path} sets disableAllHooks`);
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
 * @returns The checks.
 */
function entryChecks(ctx: Context, lock: Lock, packages: readonly string[]): Check[] {
  const planned = plannedEntries(lock.profile, packages).map(lockedOf);
  const locals = [LOCAL_SETTINGS, ...packages.map((dir) => `${dir}/${LOCAL_SETTINGS}`)];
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
      'hooks, MCP servers and ignore lines are registered and unchanged',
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
    const claude = hostVersion(ctx, 'claude');
    const antigravity = hostVersion(ctx, 'agy');
    const detected = detectRepoType(ctx.ports.files, ctx.cwd);
    const checks = hostChecks(claude, antigravity);
    const base = {
      version: ctx.kit.version,
      detected,
      hosts: { claude, antigravity },
      headless: HEADLESS,
    };
    const packages = workspacePackages(ctx.ports.files, ctx.cwd);
    const linked = readPaths(ctx, packages).flatMap((path) => {
      const reason = ctx.ports.files.unsafe(join(ctx.cwd, path), ctx.cwd);
      return reason === undefined ? [] : [reason];
    });
    if (linked.length > 0) {
      checks.push({
        id: 'unsafe-path',
        status: 'fail',
        message: `${[...new Set(linked)].join('; ')}; doctor reads nothing through a link`,
      });
      return Promise.resolve(
        outcome({
          ...base,
          installed: 'no-lock',
          lockVersion: null,
          profile: null,
          skills: [],
          checks,
        }),
      );
    }
    const lock = readLock(ctx);
    if (lock === undefined || 'code' in lock) {
      checks.push({
        id: 'lock',
        status: 'fail',
        message: lock === undefined ? `no ${LOCK_PATH}; run install` : lock.message,
      });
      return Promise.resolve(
        outcome({
          ...base,
          installed: 'no-lock',
          lockVersion: null,
          profile: null,
          skills: [],
          checks,
        }),
      );
    }
    const data = { ...base, lockVersion: lock.version, profile: lock.profile, skills: lock.skills };
    if (lock.version !== ctx.kit.version) {
      checks.push({
        id: 'lock',
        status: 'fail',
        message: `${LOCK_PATH} pins atelier ${lock.version}; run npx @corado-mx/atelier@${lock.version} doctor`,
      });
      return Promise.resolve(outcome({ ...data, installed: 'other-version', checks }));
    }
    checks.push({
      id: 'lock',
      status: 'pass',
      message: `${LOCK_PATH} pins atelier ${lock.version}`,
    });
    const files = fileChecks(ctx, lock);
    checks.push(...files.checks, ...entryChecks(ctx, lock, packages));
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
      `atelier ${data.version}: ${data.installed}, profile ${data.profile ?? 'none'}, ${String(data.skills.length)} skills`,
      ...data.checks.map((check) => `${mark[check.status]} ${check.id}: ${check.message}`),
      data.headless,
    ];
    // Messages carry paths from the repository: escape them so none can rewrite a line.
    return `${lines.map(printable).join('\n')}\n`;
  },
};
