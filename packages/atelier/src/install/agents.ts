// Writes an agent file in Antigravity's format. The kit's agents use Claude Code's tool names;
// Antigravity skips an agent whose `tools:` is not a YAML list of its own names, and has no
// `model:` values in common with Claude Code.

/** Agent tool names per action, from `skills/author-kit-item/references/host-tools.json`. */
export interface HostToolMap {
  /** Tool names by action, per host; null where the host has no such tool. */
  readonly actions: Readonly<
    Record<string, { readonly 'claude-code': string | null; readonly antigravity: string | null }>
  >;
}

/** Where the map lives in the kit. */
export const HOST_TOOLS_PATH = 'skills/author-kit-item/references/host-tools.json';

/**
 * Checks that parsed JSON is a host tool map.
 * @param value Parsed `host-tools.json`.
 * @returns The map, or undefined when its shape is wrong.
 */
export function asHostToolMap(value: unknown): HostToolMap | undefined {
  if (typeof value !== 'object' || value === null || !('actions' in value)) return undefined;
  const actions = value.actions;
  if (typeof actions !== 'object' || actions === null) return undefined;
  const out: Record<string, { 'claude-code': string | null; antigravity: string | null }> = {};
  for (const [action, names] of Object.entries(actions)) {
    if (typeof names !== 'object' || names === null) return undefined;
    const claude: unknown = Reflect.get(names, 'claude-code');
    const agy: unknown = Reflect.get(names, 'antigravity');
    if (!(typeof claude === 'string' || claude === null)) return undefined;
    if (!(typeof agy === 'string' || agy === null)) return undefined;
    out[action] = { 'claude-code': claude, antigravity: agy };
  }
  return { actions: out };
}

/**
 * Reads the tool names from a frontmatter `tools:` value and the list lines after it.
 * @param inline The text after `tools:`.
 * @param list The `- name` lines that follow.
 * @returns The names.
 */
function toolList(inline: string, list: readonly string[]): string[] {
  const text = inline.trim().replace(/^\[|\]$/g, '');
  const names = text === '' ? [] : text.split(',');
  return [...names, ...list.map((line) => line.trim().slice(2))]
    .map((name) => name.trim().replace(/^['"]|['"]$/g, ''))
    .filter((name) => name !== '');
}

/**
 * Converts a Claude Code agent file to Antigravity's format: tool names mapped and written as a
 * YAML list, `model:` and comment lines dropped. A tool with no Antigravity counterpart is left
 * out, never widened.
 * @param text The Claude Code agent file.
 * @param map The host tool map.
 * @returns The Antigravity agent file.
 */
export function toAntigravityAgent(text: string, map: HostToolMap): string {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(\r?\n[\s\S]*)?$/.exec(text);
  if (match === null) return text;
  const lines = (match[1] ?? '').split(/\r?\n/);
  const out: string[] = [];
  let tools: string[] | undefined;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    // Only a comment at column 0 is a frontmatter comment; an indented `#` belongs to a value.
    if (line.startsWith('#') || /^model\s*:/.test(line)) continue;
    const toolsLine = /^tools\s*:(.*)$/.exec(line);
    if (toolsLine === null) {
      out.push(line);
      continue;
    }
    const list: string[] = [];
    while (/^\s+-\s/.test(lines[i + 1] ?? '')) {
      list.push(lines[i + 1] ?? '');
      i += 1;
    }
    tools = toolList(toolsLine[1] ?? '', list);
    out.push('__TOOLS__');
  }
  const byClaude = new Map(
    Object.values(map.actions).map((names) => [names['claude-code'], names.antigravity]),
  );
  const mapped = [...new Set((tools ?? []).flatMap((name) => byClaude.get(name) ?? []))];
  const toolLines =
    mapped.length === 0 ? ['tools: []'] : ['tools:', ...mapped.map((n) => `  - ${n}`)];
  const front = out.flatMap((line) => (line === '__TOOLS__' ? toolLines : [line]));
  return `---\n${front.join('\n')}\n---${match[2] ?? ''}`;
}
