// Kit rule card: the few always-on rules, injected when a session starts. Kept under 2 KB.

import { join } from 'node:path';
import { isRecord } from '../host.ts';
import type { Context, SessionRule } from './types.ts';

/**
 * The rule card. A unit test keeps it under 2,048 bytes.
 * @internal Exported for the tests.
 */
export const RULE_CARD = `atelier kit rules (always on):
- Work on a branch that starts with the ticket id, such as cor-123-short-name. Never push to the default branch; open a pull request.
- Never print, read or commit secrets: no env or printenv, no reading .env or key files, no tokens in commands. Pass secrets with bws run -- <command>.
- Before you stop or open a pull request, run the local gates: typecheck, lint, format check and unit tests. Never skip git hooks or install without the lockfile.
- Tests assert outcomes through the public interface. Expected values come from the spec, not from the code. Each test must fail when its behavior breaks.
- When a test fails, decide whether the product or the test is wrong before you edit. Never weaken, skip or delete an assertion to get green.
- The guard hooks stop accidents. When one denies a command, read the reason and change the approach; never reword the command to get past it.
- The using-atelier skill lists the kit's skills and when each one applies.`;

/** Where each host's installed kit lives, relative to the repository root. */
const INSTALLED_KIT = {
  claude: '.claude/skills/atelier/.claude-plugin/plugin.json',
  antigravity: '.agents/plugins/atelier',
  codex: '.codex/skills/atelier',
} as const;

/**
 * Builds the install hint when the lock file exists but this clone has no installed kit.
 * @param ctx What the rule can read.
 * @returns The hint, or undefined when none is needed.
 */
function installHint(ctx: Context): string | undefined {
  let root: string | undefined;
  try {
    root = ctx.repo.root();
  } catch {
    return undefined;
  }
  if (root === undefined || !ctx.ports.exists(join(root, 'atelier.lock.json'))) return undefined;
  if (ctx.ports.exists(join(root, INSTALLED_KIT[ctx.host]))) return undefined;
  const lock = ctx.repo.readRootJson('atelier.lock.json');
  const version = isRecord(lock) ? lock['version'] : undefined;
  const pinned =
    typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version)
      ? `npx @corado-mx/atelier@${version} install`
      : 'npx @corado-mx/atelier@<version> install, with the version in atelier.lock.json';
  return `The atelier skills are not installed in this clone or worktree. Run: ${pinned}`;
}

/** Injects the rule card, and the install command when the kit is missing. */
export const ruleCard: SessionRule = {
  id: 'kit-rule-card',
  title: 'Inject the kit rule card; tell the agent to install the kit when it is missing',
  profile: 'core',
  event: 'SessionStart',
  context(ctx) {
    const hint = installHint(ctx);
    return hint === undefined ? RULE_CARD : `${RULE_CARD}\n${hint}`;
  },
};
