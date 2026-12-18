// `atelier install`: writes the kit into this repository for the providers the engineer picks,
// merges the hook and ignore entries into shared files, commits nothing itself, and writes
// `atelier.lock.json`.

import { join } from 'node:path';
import type { Command, Outcome } from '../cli/command.ts';
import { printable, type Notice } from '../cli/notice.ts';
import { isProfile, PROFILES, type Profile } from '../kit/profiles.ts';
import {
  isProvider,
  PROVIDER_NAMES,
  PROVIDER_TREES,
  PROVIDERS,
  type Provider,
} from '../kit/providers.ts';
import {
  planInstall,
  PROVIDER_FLAGS,
  type InstallRequest,
  type SkillChoice,
} from '../install/plan.ts';

/** What `install` reports. */
interface InstallData {
  /** The kit version installed. */
  readonly version: string;
  /** The profile, or null for the core only. */
  readonly profile: Profile | null;
  /** The installed skills, by provider. */
  readonly providers: Readonly<Partial<Record<Provider, readonly string[]>>>;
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
  /** What each selected provider needs before the kit works there. */
  readonly next: readonly string[];
}

/** What each provider needs after install, from its own loading rules. */
const NEXT_STEPS: Readonly<Record<Provider, string>> = {
  claude: `Claude Code: headless runs (claude -p, CI, evals) and untrusted clones do not load ${PROVIDER_TREES.claude}; pass --plugin-dir ${PROVIDER_TREES.claude} or set CLAUDE_CODE_PLUGIN_DIRS. The guards run either way.`,
  antigravity: `Antigravity: the plugin in ${PROVIDER_TREES.antigravity} and the hooks in .agents/hooks.json load in this workspace.`,
  codex: `Codex: trust this project, then review and trust the hooks in .codex/hooks.json with /hooks; Codex runs no project hook before that.`,
};

/**
 * Reads `--add` and `--remove` values: `skill`, or `provider:skill` for one provider.
 * @param values The values.
 * @param flag The flag, for messages.
 * @param refusals Where problems go.
 * @returns The choices.
 */
function readChoices(values: readonly string[], flag: string, refusals: Notice[]): SkillChoice[] {
  return values.flatMap((value): SkillChoice[] => {
    const at = value.indexOf(':');
    if (at === -1) return [{ provider: undefined, skill: value }];
    const provider = value.slice(0, at);
    if (!isProvider(provider)) {
      refusals.push({
        code: 'usage',
        message: `${flag} ${value}: "${provider}" is not a provider; use ${PROVIDERS.join(', ')}`,
      });
      return [];
    }
    return [{ provider, skill: value.slice(at + 1) }];
  });
}

/** The install command. */
export const install: Command<InstallRequest, InstallData> = {
  name: 'install',
  summary: `write the kit into this repository for the providers you pick (${PROVIDER_FLAGS})`,
  flags: ['claude', 'antigravity', 'codex', 'profile', 'add', 'remove'],
  parse(line) {
    const refusals: Notice[] = [];
    const [name] = line.values.get('profile') ?? [];
    if (name !== undefined && !isProfile(name)) {
      refusals.push({ code: 'usage', message: `--profile must be one of ${PROFILES.join(', ')}` });
    }
    const add = readChoices(line.values.get('add') ?? [], '--add', refusals);
    const remove = readChoices(line.values.get('remove') ?? [], '--remove', refusals);
    /** Names a choice for messages. */
    const label = (c: SkillChoice): string =>
      c.provider === undefined ? c.skill : `${c.provider}:${c.skill}`;
    for (const choice of add.filter((a) => remove.some((r) => label(r) === label(a)))) {
      refusals.push({ code: 'usage', message: `"${label(choice)}" is in both --add and --remove` });
    }
    if (refusals.length > 0) return { input: null, refusals };
    const providers = PROVIDERS.filter((provider) => line.switches.has(provider));
    return {
      input: { providers, profile: isProfile(name) ? name : undefined, add, remove },
      refusals: [],
    };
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
    const selected = PROVIDERS.filter((p) => plan.lock.providers[p] !== undefined);
    return Promise.resolve({
      ok: true,
      data: {
        version: plan.lock.version,
        profile: plan.lock.profile,
        providers: Object.fromEntries(
          selected.map((p) => [p, plan.lock.providers[p]?.skills ?? []]),
        ),
        dryRun,
        written: plan.changes.filter((c) => c.data !== undefined).map((c) => c.path),
        removed: plan.changes.filter((c) => c.data === undefined).map((c) => c.path),
        unchanged: plan.unchanged,
        merged: plan.merged,
        next: selected.map((p) => NEXT_STEPS[p]),
      },
      refusals: [],
      warnings: plan.warnings,
    });
  },
  print({ data }) {
    const verb = data.dryRun ? 'would write' : 'wrote';
    const lines = [
      `atelier ${data.version}, profile ${data.profile ?? 'none (core only)'}`,
      ...PROVIDERS.flatMap((p) => {
        const skills = data.providers[p];
        return skills === undefined
          ? []
          : [`${PROVIDER_NAMES[p]}: ${String(skills.length)} skills`];
      }),
      `${verb} ${String(data.written.length)} files, ${data.dryRun ? 'would remove' : 'removed'} ${String(data.removed.length)}, ${String(data.unchanged)} unchanged`,
    ];
    if (data.merged.length > 0) {
      lines.push(
        `${data.dryRun ? 'would merge' : 'merged'} entries into ${data.merged.join(', ')}`,
      );
    }
    lines.push(...data.next);
    if (data.dryRun) lines.push('Dry run: nothing was written.');
    return `${lines.map(printable).join('\n')}\n`;
  },
};
