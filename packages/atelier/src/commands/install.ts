// `atelier install`: writes the kit into this repository for both hosts, merges the hook and MCP
// entries into shared files, commits nothing itself, and writes `atelier.lock.json`.

import { join } from 'node:path';
import type { Command, Outcome } from '../cli/command.ts';
import type { Notice } from '../cli/notice.ts';
import { isProfile, PROFILES, type Profile } from '../kit/profiles.ts';
import { planInstall, type InstallRequest } from '../install/plan.ts';
import { HOST_TREES } from '../install/trees.ts';

/** What `install` reports. */
interface InstallData {
  /** The kit version installed. */
  readonly version: string;
  /** The profile, or null for the core only. */
  readonly profile: Profile | null;
  /** The installed skills. */
  readonly skills: readonly string[];
  /** True when nothing was written. */
  readonly dryRun: boolean;
  /** Files written, or that would be. */
  readonly written: readonly string[];
  /** Files removed, or that would be. */
  readonly removed: readonly string[];
  /** Files already as planned. */
  readonly unchanged: number;
  /** Shared files that hold kit entries. */
  readonly merged: readonly string[];
  /** How headless runs load the skills. */
  readonly headless: string;
}

/** What headless runs must do, because they skip the project's plugin folder. */
const HEADLESS = `Headless runs (claude -p, CI, evals) and untrusted clones do not load ${HOST_TREES.claude}; pass --plugin-dir ${HOST_TREES.claude} or set CLAUDE_CODE_PLUGIN_DIRS. The guards run either way.`;

/** The install command. */
export const install: Command<InstallRequest, InstallData> = {
  name: 'install',
  summary: 'write the kit into this repository for Claude Code and Antigravity',
  flags: ['profile', 'add', 'remove'],
  parse(line) {
    const refusals: Notice[] = [];
    const [name] = line.values.get('profile') ?? [];
    if (name !== undefined && !isProfile(name)) {
      refusals.push({ code: 'usage', message: `--profile must be one of ${PROFILES.join(', ')}` });
    }
    const add = line.values.get('add') ?? [];
    const remove = line.values.get('remove') ?? [];
    for (const skill of add.filter((s) => remove.includes(s))) {
      refusals.push({ code: 'usage', message: `"${skill}" is in both --add and --remove` });
    }
    if (refusals.length > 0) return { input: null, refusals };
    return { input: { profile: isProfile(name) ? name : undefined, add, remove }, refusals: [] };
  },
  preflight(input, ctx) {
    return Promise.resolve(planInstall(ctx, input).refusals);
  },
  run(input, ctx, dryRun): Promise<Outcome<InstallData>> {
    const plan = planInstall(ctx, input);
    if (!dryRun) {
      for (const change of plan.changes) {
        const path = join(ctx.cwd, change.path);
        if (change.data === undefined) ctx.ports.files.remove(path, ctx.cwd);
        else ctx.ports.files.write(path, change.data, ctx.cwd);
      }
    }
    return Promise.resolve({
      ok: true,
      data: {
        version: plan.lock.version,
        profile: plan.lock.profile,
        skills: plan.lock.skills,
        dryRun,
        written: plan.changes.filter((c) => c.data !== undefined).map((c) => c.path),
        removed: plan.changes.filter((c) => c.data === undefined).map((c) => c.path),
        unchanged: plan.unchanged,
        merged: plan.merged,
        headless: HEADLESS,
      },
      refusals: [],
      warnings: plan.warnings,
    });
  },
  print({ data }) {
    const verb = data.dryRun ? 'would write' : 'wrote';
    const lines = [
      `atelier ${data.version}, profile ${data.profile ?? 'none (core only)'}, ${String(data.skills.length)} skills`,
      `${verb} ${String(data.written.length)} files, ${data.dryRun ? 'would remove' : 'removed'} ${String(data.removed.length)}, ${String(data.unchanged)} unchanged`,
      data.headless,
    ];
    if (data.merged.length > 0) {
      lines.splice(
        2,
        0,
        `${data.dryRun ? 'would merge' : 'merged'} entries into ${data.merged.join(', ')}`,
      );
    }
    if (data.dryRun) lines.push('Dry run: nothing was written.');
    return `${lines.join('\n')}\n`;
  },
};
