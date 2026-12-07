// Tool names each host documents, copied from its hooks reference. The static check compares the
// guard's per-host tool map against these lists.
// Claude Code: https://code.claude.com/docs/en/hooks#pretooluse-input
// Antigravity: https://antigravity.google/docs/hooks#supported-tools
// Codex: the hook tool names in codex-rs/core/src/tools/hook_names.rs and the shell handler, at
// https://github.com/openai/codex/blob/2d42293d1d32079068f1e4ed8aa70fdbf146ec01/codex-rs/core/src/tools/hook_names.rs
// (`Write`, `Edit` and `Agent` are matcher aliases; hook input carries `apply_patch` and `spawn_agent`).

/** Tool names each host documents for hook matchers. */
export const DOCUMENTED_TOOLS = {
  claude: [
    'Bash',
    'PowerShell',
    'Monitor',
    'Read',
    'Write',
    'Edit',
    'MultiEdit',
    'NotebookEdit',
    'Glob',
    'Grep',
    'WebFetch',
    'WebSearch',
    'Agent',
    'AskUserQuestion',
    'ExitPlanMode',
  ],
  antigravity: [
    'read_file',
    'write_file',
    'edit_file',
    'search_web',
    'run_command',
    'manage_task',
    'schedule',
    'call_mcp_tool',
    'list_resources',
    'read_resource',
    'invoke_subagent',
    'define_subagent',
    'send_message',
    'manage_subagents',
    'ask_question',
    'generate_image',
  ],
  codex: ['Bash', 'apply_patch', 'spawn_agent', 'Write', 'Edit', 'Agent'],
} as const;

/** Antigravity's retired tool names, which a matcher never matches. */
export const RETIRED_TOOLS = ['view_file', 'write_to_file', 'replace_file_content'];
