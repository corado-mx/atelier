// Reports after an edit: format and lint for the edited file, and the workflow checker for files
// under `.github`. Claude Code shows the report to the agent; Antigravity cannot, so its stop gate
// runs the same checks.

import { relative, sep } from 'node:path';
import { checkEditedFile, checkWorkflows } from './checks.ts';
import type { Context, ReportRule } from './types.ts';

/**
 * Finds the edited files inside the repository.
 * @param paths Paths the tool wrote.
 * @param ctx What the rule can read.
 * @returns The root and the files under it, or undefined outside a repository.
 */
function editedFiles(
  paths: readonly string[],
  ctx: Context,
): { root: string; files: string[] } | undefined {
  const root = ctx.repo.root();
  if (root === undefined) return undefined;
  return { root, files: paths.filter((path) => path.startsWith(root + sep)) };
}

/** Reports format and lint failures in an edited file. */
export const lintAfterEdit: ReportRule = {
  id: 'lint-and-format-after-edits',
  title: 'Report format and lint failures in the file just edited',
  profile: 'core',
  event: 'PostToolUse',
  tools: ['edit', 'write'],
  hosts: ['claude'],
  report(call, ctx) {
    const found = editedFiles(call.tool.paths, ctx);
    if (found === undefined) return [];
    return found.files.flatMap((file) =>
      checkEditedFile(ctx.ports, file, found.root).map((failure) =>
        failure.unrunnable === true
          ? `${failure.label} ${failure.output}`
          : `${failure.label} failed:\n${failure.output}`,
      ),
    );
  },
};

/** Reports workflow checker failures after an edit under `.github`. */
export const workflowAfterEdit: ReportRule = {
  id: 'workflow-check-after-edits',
  title: 'Run check-workflows.mjs after an edit under .github and report what it finds',
  profile: 'core',
  event: 'PostToolUse',
  tools: ['edit', 'write'],
  hosts: ['claude'],
  report(call, ctx) {
    const found = editedFiles(call.tool.paths, ctx);
    if (found === undefined) return [];
    const touched = found.files.some((file) =>
      relative(found.root, file).startsWith(`.github${sep}`),
    );
    if (!touched) return [];
    const failure = checkWorkflows(ctx.ports, found.root);
    if (failure === undefined) return [];
    return [`${failure.label} failed; the stop gate blocks until it passes:\n${failure.output}`];
  },
};
