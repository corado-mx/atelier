// `atelier doctor`: checks the host versions, the lock, that the committed guard and its
// registrations match this kit version byte for byte, the installed skill files, and the
// repository type against the installed profile. Read-only; `--dry-run` changes nothing.

import { join } from 'node:path';
import { MIN_CLAUDE_CODE_VERSION } from '../../../guard/src/registrations.ts';
import type { Command, Context, Outcome } from '../cli/command.ts';
import type { Notice } from '../cli/notice.ts';
import { readCatalog } from '../kit/catalog.ts';
import { resolveSelection, type Profile } from '../kit/profiles.ts';
import { detectRepoType } from '../kit/repo-type.ts';
import { compareVersions, LOCK_PATH, sha256, type Lock } from '../lock.ts';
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
type Installed = 'installed' | 'not-installed' | 'no-lock';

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

/**
 * Reads a host's version from its `--version` output.
 * @param ctx What the command can reach.
 * @param program The host's program.
 * @returns The x.y.z version, or null when the program is missing or prints none.
 */
function hostVersion(ctx: Context, program: string): string | null {
  const result = ctx.ports.programs.run(program, ['--version'], ctx.cwd);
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
 * Checks the kit files against this kit version: the committed guard byte for byte, and the
 * plugin trees, which a fresh clone lacks until install runs.
 * @param ctx What the command can reach.
 * @param lock The lock.
 * @returns The checks and whether the skills are installed.
 */
function fileChecks(ctx: Context, lock: Lock): { checks: Check[]; installed: Installed } {
  const catalog = readCatalog(ctx.ports.files, ctx.kit);
  const { skills } = resolveSelection(catalog.skills, lock);
  const expected = ownedFiles(ctx.ports.files, catalog, skills);
  const checks: Check[] = [];
  const trees = Object.values(HOST_TREES).map((base) => `${base}/`);
  const committed = expected.filter((file) => !trees.some((base) => file.path.startsWith(base)));
  const installedFiles = expected.filter((file) =>
    trees.some((base) => file.path.startsWith(base)),
  );
  const differs = committed.filter((file) => {
    const current = ctx.ports.files.read(join(ctx.cwd, file.path));
    return current === undefined || sha256(current) !== sha256(file.data);
  });
  checks.push(
    differs.length === 0
      ? {
          id: 'guard-bundle',
          status: 'pass',
          message: `the committed guard matches atelier ${ctx.kit.version} byte for byte`,
        }
      : {
          id: 'guard-bundle',
          status: 'fail',
          message: `${differs.map((f) => f.path).join(', ')} differ from atelier ${ctx.kit.version}; run install`,
        },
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
  const missing = installedFiles.filter(
    (file) => !ctx.ports.files.exists(join(ctx.cwd, file.path)),
  );
  const edited = installedFiles.filter((file) => {
    const current = ctx.ports.files.read(join(ctx.cwd, file.path));
    return current !== undefined && sha256(current) !== sha256(file.data);
  });
  if (edited.length > 0) {
    checks.push({
      id: 'skill-files',
      status: 'fail',
      message: `edited by hand: ${edited.map((f) => f.path).join(', ')}`,
    });
  }
  if (missing.length > 0) {
    checks.push({
      id: 'skill-files',
      status: 'warn',
      message: `the skills are not installed in this clone; run npx @corado-mx/atelier@${lock.version} install`,
    });
    return { checks, installed: 'not-installed' };
  }
  if (edited.length === 0) {
    checks.push({
      id: 'skill-files',
      status: 'pass',
      message: `${String(skills.length)} skills installed for both hosts`,
    });
  }
  return { checks, installed: 'installed' };
}

/**
 * Checks that every hook, MCP and ignore entry this version registers is in its file, in the
 * root and in every workspace package.
 * @param ctx What the command can reach.
 * @param lock The lock.
 * @returns The checks.
 */
function entryChecks(ctx: Context, lock: Lock): Check[] {
  const planned = plannedEntries(lock.profile, workspacePackages(ctx.ports.files, ctx.cwd)).map(
    lockedOf,
  );
  const missing: string[] = [];
  const kept: string[] = [];
  for (const entry of planned) {
    const found = findEntry(readText(ctx, entry.file), entry);
    if (found === 'present') continue;
    if (found === 'other') kept.push(`${entry.file} ${[...entry.at, entry.key ?? ''].join('.')}`);
    else missing.push(entry.file);
  }
  const checks: Check[] = [];
  checks.push(
    missing.length === 0
      ? {
          id: 'registrations',
          status: 'pass',
          message: 'hooks, MCP servers and ignore lines are registered',
        }
      : {
          id: 'registrations',
          status: 'fail',
          message: `missing or changed entries in ${[...new Set(missing)].join(', ')}; run install`,
        },
  );
  if (kept.length > 0) {
    checks.push({
      id: 'user-entries',
      status: 'warn',
      message: `your own value kept at ${kept.join(', ')}`,
    });
  }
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
      return Promise.resolve(outcome({ ...data, installed: 'not-installed', checks }));
    }
    checks.push({
      id: 'lock',
      status: 'pass',
      message: `${LOCK_PATH} pins atelier ${lock.version}`,
    });
    const files = fileChecks(ctx, lock);
    checks.push(...files.checks, ...entryChecks(ctx, lock));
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
    return `${lines.join('\n')}\n`;
  },
};
