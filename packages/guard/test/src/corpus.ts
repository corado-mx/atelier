// Loads the labeled replay corpus and turns each case into hook input for either host.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HostId, Rendered } from '../../src/host.ts';
import { hookOutput } from './output.ts';

/** Tool kinds a corpus case can use. */
type CaseTool = 'shell' | 'read' | 'search' | 'edit' | 'write';

/** A repository state a case runs in. */
export interface CorpusContext {
  /** The checked-out branch, or null when detached. */
  readonly branch: string | null;
  /** Whether gitleaks finds a secret. */
  readonly gitleaks: 'clean' | 'leak';
  /** The login gh reports as active. */
  readonly ghLogin: string;
  /** The account `atelier.config.json` names. */
  readonly account: string;
}

/** One case to replay. */
export interface Case {
  /** A readable label. */
  readonly label: string;
  /** The context name. */
  readonly context: string;
  /** The tool. */
  readonly tool: CaseTool;
  /** The command line, or the path (`glob:<glob>` for a search glob). */
  readonly input: string;
  /** Rule ids that must deny it, sorted; empty when it must be allowed. */
  readonly denies: readonly string[];
}

/** A deny and its harmless near-twin, as written in the corpus. */
interface RawPair {
  readonly rule: string;
  readonly context?: string;
  readonly tool?: CaseTool;
  readonly deny: string;
  readonly allow: string;
}

/** A labeled row, as written in the corpus. */
interface RawRow {
  readonly context?: string;
  readonly tool?: CaseTool;
  readonly input: string;
  readonly denies: readonly string[];
}

/** The corpus file. */
interface RawCorpus {
  readonly contexts: Readonly<Record<string, CorpusContext>>;
  readonly pairs: readonly RawPair[];
  readonly rows: readonly RawRow[];
}

/** The corpus, read once. */
export const CORPUS = JSON.parse(
  readFileSync(join(import.meta.dirname, 'fixtures', 'corpus.json'), 'utf8'),
) as RawCorpus;

/** The deny side of every pair, with its twin. */
export const PAIRS = CORPUS.pairs.map((pair) => {
  const context = pair.context ?? 'feature';
  const tool = pair.tool ?? 'shell';
  const deny: Case = {
    label: `deny ${pair.deny}`,
    context,
    tool,
    input: pair.deny,
    denies: [pair.rule],
  };
  const allow: Case = {
    label: `allow ${pair.allow}`,
    context,
    tool,
    input: pair.allow,
    denies: [],
  };
  return { rule: pair.rule, deny, allow };
});

/** Every case: both sides of each pair, then the rows. */
export const CASES: readonly Case[] = [
  ...PAIRS.flatMap((pair) => [pair.deny, pair.allow]),
  ...CORPUS.rows.map((row) => ({
    label: `${row.denies.length === 0 ? 'allow' : 'deny'} ${row.input}`,
    context: row.context ?? 'feature',
    tool: row.tool ?? 'shell',
    input: row.input,
    denies: [...row.denies].sort(),
  })),
];

/**
 * Tells whether a host can run a case: Antigravity has no search tool, and Codex reads and searches
 * through its shell, with no tool of its own for either.
 * @param host The host.
 * @param item The case.
 * @returns True when the host has the case's tool.
 */
export function hostRuns(host: HostId, item: Case): boolean {
  if (host === 'codex') return item.tool !== 'read' && item.tool !== 'search';
  return !(host === 'antigravity' && item.tool === 'search');
}

/**
 * Builds the hook input a host sends for a case before the tool runs.
 * @param host The host.
 * @param item The case.
 * @param cwd The session folder.
 * @param home The home folder, for `~` paths.
 * @returns The stdin JSON.
 */
export function preToolInput(host: HostId, item: Case, cwd: string, home: string): string {
  const path = item.input.startsWith('~/')
    ? join(home, item.input.slice(2))
    : join(cwd, item.input);
  if (host === 'claude') {
    const tools = {
      shell: { tool_name: 'Bash', tool_input: { command: item.input, description: 'replay' } },
      read: { tool_name: 'Read', tool_input: { file_path: path } },
      edit: {
        tool_name: 'Edit',
        tool_input: { file_path: path, old_string: 'a', new_string: 'b' },
      },
      write: { tool_name: 'Write', tool_input: { file_path: path, content: 'x' } },
      search: {
        tool_name: 'Grep',
        tool_input: item.input.startsWith('glob:')
          ? { pattern: 'TOKEN', glob: item.input.slice('glob:'.length) }
          : { pattern: 'TOKEN', path },
      },
    };
    return JSON.stringify({
      session_id: 'replay',
      transcript_path: join(home, 'transcript.jsonl'),
      cwd,
      permission_mode: 'default',
      hook_event_name: 'PreToolUse',
      tool_use_id: 'toolu_replay',
      ...tools[item.tool],
    });
  }
  if (host === 'codex') {
    // Codex sends Claude Code's fields; an edit or a new file is one `apply_patch` patch.
    const header = item.tool === 'write' ? 'Add File' : 'Update File';
    const tool =
      item.tool === 'shell'
        ? { tool_name: 'Bash', tool_input: { command: item.input } }
        : {
            tool_name: 'apply_patch',
            tool_input: { command: `*** Begin Patch\n*** ${header}: ${path}\n+x\n*** End Patch\n` },
          };
    return JSON.stringify({
      session_id: 'replay',
      turn_id: 'turn',
      transcript_path: null,
      cwd,
      hook_event_name: 'PreToolUse',
      model: 'replay',
      permission_mode: 'default',
      tool_use_id: 'call_replay',
      ...tool,
    });
  }
  const calls = {
    shell: { name: 'run_command', args: { CommandLine: item.input, WaitMsBeforeAsync: 0 } },
    read: { name: 'read_file', args: { Path: path } },
    edit: { name: 'edit_file', args: { Path: path, Target: 'a', Replacement: 'b' } },
    write: { name: 'write_file', args: { Path: path, Content: 'x' } },
    search: { name: 'search_web', args: { query: item.input } },
  };
  return JSON.stringify({
    toolCall: { id: 'toolu_replay', ...calls[item.tool] },
    stepIdx: 1,
    hookEventName: 'PreToolUse',
    cwd,
    conversationId: 'replay',
    workspacePaths: [cwd],
    transcriptPath: join(home, 'transcript.jsonl'),
    artifactDirectoryPath: home,
    modelName: 'replay',
  });
}

/** A host's answer to a tool call, read back. */
export interface Verdict {
  /** True when the host would block the call. */
  readonly denied: boolean;
  /** Rule ids named in the reason, sorted, without repeats. */
  readonly rules: readonly string[];
  /** The reason text. */
  readonly reason: string;
}

/**
 * Reads what a host would do with the guard's output for a tool call, following each host's
 * documented contract.
 * @param host The host.
 * @param out What the guard printed and its exit code.
 * @returns The verdict.
 */
export function readVerdict(host: HostId, out: Rendered): Verdict {
  /** Reads the rule ids a reason lists. */
  const ids = (text: string): string[] =>
    [...new Set([...text.matchAll(/^- \[([a-z-]+)\]/gm)].map((match) => match[1] ?? ''))].sort();
  if (host === 'claude' || host === 'codex') {
    if (out.exitCode === 2) return { denied: true, rules: ids(out.stderr), reason: out.stderr };
    if (out.exitCode !== 0)
      throw new Error(`claude: exit ${String(out.exitCode)} is a hook failure`);
    if (out.stdout.trim() === '') return { denied: false, rules: [], reason: '' };
    const data = hookOutput(out.stdout);
    const reason = data.hookSpecificOutput?.permissionDecisionReason ?? '';
    const denied = data.hookSpecificOutput?.permissionDecision === 'deny';
    return { denied, rules: denied ? ids(reason) : [], reason };
  }
  if (out.exitCode !== 0) throw new Error(`antigravity: exit ${String(out.exitCode)} fails open`);
  const data = hookOutput(out.stdout);
  const reason = data.reason ?? '';
  if (data.decision === 'deny') return { denied: true, rules: ids(reason), reason };
  if (data.decision === 'allow') return { denied: false, rules: [], reason };
  throw new Error(`antigravity: unexpected decision ${String(data.decision)}`);
}
