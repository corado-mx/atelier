// Loads `claude plugin eval` cases (`evals/<skill>.<case>/prompt.md` plus `graders/*.md`) and the
// skills they test, for the static checks and the grader proofs in this folder. No dependencies:
// it reads the flat frontmatter the cases use (plain, quoted, flow-list and flow-map values).

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * @typedef {object} Frontmatter
 * @property {Record<string, unknown>} data Parsed keys.
 * @property {string} body Text after the closing `---`.
 */

/**
 * @typedef {object} Grader
 * @property {string} name File name without `.md`.
 * @property {Record<string, unknown>} config Parsed frontmatter.
 * @property {string[]} allow Rule ids waived by a valid waiver line in the frontmatter.
 * @property {Waiver[]} waivers Every waiver line in the frontmatter, valid or not.
 */

/**
 * @typedef {object} Waiver
 * @property {string} file File the waiver is in, relative to the case folder.
 * @property {string} rule Rule id it waives.
 * @property {string} reason Why, as written.
 * @property {string | null} problem Why the waiver is refused, or null when it holds.
 */

/**
 * @typedef {object} EvalCase
 * @property {string} name Folder name, `<skill>.<case>`.
 * @property {string} dir Absolute folder path.
 * @property {string} skill Text before the first dot.
 * @property {Record<string, unknown>} meta Prompt frontmatter.
 * @property {string} prompt Prompt body, the text the agent receives.
 * @property {string[] | null} tags Prompt tags; null when a `tags` key exists but cannot be read.
 * @property {Grader[]} graders Graders in file-name order.
 * @property {string[]} allow Rule ids waived by a valid waiver line in prompt.md's frontmatter.
 * @property {Waiver[]} waivers Every waiver line in the case, valid or not.
 */

/**
 * @typedef {object} SkillInfo
 * @property {string} name Folder name.
 * @property {boolean} personOnly True when the skill sets `disable-model-invocation: true`.
 * @property {string} description The frontmatter description.
 */

/**
 * Splits a flow collection's inner text on top-level commas, respecting quotes and nesting.
 * @param {string} text Text between the brackets.
 * @returns {string[]} Trimmed items.
 */
function splitFlow(text) {
  /** @type {string[]} */
  const items = [];
  let depth = 0;
  /** @type {string | null} */
  let quote = null;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote !== null) {
      if (ch === '\\' && quote === '"') i += 1;
      else if (ch === quote) quote = null;
    } else if (ch === "'" || ch === '"') quote = ch;
    else if (ch === '[' || ch === '{') depth += 1;
    else if (ch === ']' || ch === '}') depth -= 1;
    else if (ch === ',' && depth === 0) {
      items.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  const last = text.slice(start).trim();
  if (last !== '') items.push(last);
  return items;
}

/**
 * Parses one YAML scalar or flow value as the cases write them.
 * @param {string} raw The value text.
 * @returns {unknown} The value.
 */
export function parseValue(raw) {
  const text = raw.trim();
  if (text.startsWith("'") && text.endsWith("'") && text.length >= 2) {
    return text.slice(1, -1).replaceAll("''", "'");
  }
  if (text.startsWith('"') && text.endsWith('"') && text.length >= 2) {
    try {
      return JSON.parse(text);
    } catch {
      return text.slice(1, -1);
    }
  }
  if (text.startsWith('[') && text.endsWith(']')) {
    return splitFlow(text.slice(1, -1)).map(parseValue);
  }
  if (text.startsWith('{') && text.endsWith('}')) {
    /** @type {Record<string, unknown>} */
    const map = {};
    for (const item of splitFlow(text.slice(1, -1))) {
      const at = item.indexOf(':');
      if (at > 0) map[item.slice(0, at).trim()] = parseValue(item.slice(at + 1));
    }
    return map;
  }
  if (/^-?\d+(?:\.\d+)?$/.test(text)) return Number(text);
  if (text === 'true') return true;
  if (text === 'false') return false;
  if (text === 'null' || text === '~' || text === '') return null;
  return text;
}

/**
 * Parses a Markdown file's flat frontmatter.
 * @param {string} text File text.
 * @returns {Frontmatter} Keys and body; no keys when there is no frontmatter.
 */
export function parseFrontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (match === null) return { data: {}, body: text };
  /** @type {Record<string, unknown>} */
  const data = {};
  /** @type {string | null} */
  let last = null;
  for (const line of match[1].split(/\r?\n/)) {
    if (/^\s*(?:#|$)/.test(line)) continue;
    const key = /^([A-Za-z0-9_-]+):(.*)$/.exec(line);
    const item = /^\s+-\s+(.*)$/.exec(line);
    if (key !== null) {
      last = key[1];
      data[last] = parseValue(key[2]);
    } else if (
      item !== null &&
      last !== null &&
      (data[last] === null || Array.isArray(data[last]))
    ) {
      // A block list: `key:` on its own line, then `  - item` lines.
      data[last] = [...(Array.isArray(data[last]) ? data[last] : []), parseValue(item[1])];
    }
  }
  return { data, body: text.slice(match[0].length) };
}

/**
 * Finds frontmatter lines that a YAML parser rejects or reads differently, the way the runner's
 * parser would: an unclosed or wrongly escaped quoted value, or a plain value holding `: ` or ` #`.
 * Mirrors the skill frontmatter check in `author-kit-item`.
 * @param {string} text File text.
 * @returns {string[]} One message per problem; empty when the frontmatter reads cleanly.
 */
export function frontmatterProblems(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (match === null) return [];
  /** @type {string[]} */
  const problems = [];
  const lines = match[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\s*(?:#|$)/.test(line) || /^\s/.test(line)) continue;
    const key = /^([A-Za-z0-9_-]+):(?:[ \t]+(.*))?$/.exec(line);
    if (key === null) {
      problems.push(`line ${i + 2}: expected "key: value", got "${line.trim()}"`);
      continue;
    }
    const raw = (key[2] ?? '').trim();
    if (raw.startsWith("'")) {
      if (!/^'(?:[^']|'')*'$/.test(raw)) {
        problems.push(
          `key "${key[1]}": the single-quoted value is not closed; write a quote inside it as ''`,
        );
      }
    } else if (raw.startsWith('"')) {
      try {
        JSON.parse(raw);
      } catch {
        problems.push(`key "${key[1]}": the double-quoted value is not closed or has a bad escape`);
      }
    } else if (!/^[[{>|]/.test(raw) && (/: /.test(raw) || / #/.test(raw))) {
      problems.push(`key "${key[1]}": a plain value holds ": " or " #"; quote it`);
    }
  }
  return problems;
}

/**
 * Reads the `tags` key as a list, in flow (`[a, b]`), block (`- a`) or scalar (`a`) form.
 * @param {Record<string, unknown>} data Parsed frontmatter.
 * @returns {string[] | null} The tags; none when the key is absent; null when the key exists but
 *   holds no readable list, which callers must treat as an error rather than as no tags.
 */
export function readTags(data) {
  if (!('tags' in data)) return [];
  const value = data.tags;
  if (Array.isArray(value) && value.every((tag) => typeof tag === 'string' && tag !== '')) {
    return value.map(String);
  }
  if (typeof value === 'string' && value !== '') return [value];
  return null;
}

/**
 * Reads a folder's entries, or none when it is missing.
 * @param {string} dir Folder path.
 * @returns {import('node:fs').Dirent[]} Entries sorted by name.
 */
function entries(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
}

/** Rules a waiver may set aside; every other rule, `decided-by-construction` included, holds. */
export const WAIVABLE = new Set(['prompt-leaks-grader', 'prompt-reuses-skill-text']);

/** Shortest reason a waiver must give. */
export const MIN_REASON = 10;

/**
 * Reads the `# allow: <rule-id> <reason>` lines of a file's frontmatter. Lines in the body count
 * for nothing; a short reason or a rule that cannot be waived makes the waiver invalid.
 * @param {string} text File text.
 * @param {string} file File name for the report.
 * @returns {Waiver[]} The waivers.
 */
export function readWaivers(text, file) {
  const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (head === null) return [];
  return [...head[1].matchAll(/^#\s*allow:\s*([\w-]+)[ \t]*(.*)$/gm)].map((m) => {
    const reason = m[2].trim();
    /** @type {string | null} */
    let problem = null;
    if (!WAIVABLE.has(m[1])) problem = `rule ${m[1]} cannot be waived`;
    else if (reason.length < MIN_REASON)
      problem = `the reason must be at least ${MIN_REASON} characters`;
    return { file, rule: m[1], reason, problem };
  });
}

/**
 * Loads one case folder.
 * @param {string} dir Case folder.
 * @param {string} name Folder name.
 * @returns {EvalCase} The case.
 */
export function loadCase(dir, name) {
  const promptFile = join(dir, 'prompt.md');
  const promptText = existsSync(promptFile) ? readFileSync(promptFile, 'utf8') : '';
  const { data, body } = parseFrontmatter(promptText);
  const promptWaivers = readWaivers(promptText, 'prompt.md');
  const graders = entries(join(dir, 'graders'))
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => {
      const text = readFileSync(join(dir, 'graders', entry.name), 'utf8');
      const waivers = readWaivers(text, `graders/${entry.name}`);
      const allow = waivers.filter((w) => w.problem === null).map((w) => w.rule);
      return { name: entry.name.slice(0, -3), config: parseFrontmatter(text).data, allow, waivers };
    });
  const tags = readTags(data);
  const dot = name.indexOf('.');
  return {
    name,
    dir,
    skill: dot > 0 ? name.slice(0, dot) : name,
    meta: data,
    prompt: body,
    tags,
    graders,
    allow: promptWaivers.filter((w) => w.problem === null).map((w) => w.rule),
    waivers: [...promptWaivers, ...graders.flatMap((g) => g.waivers)],
  };
}

/**
 * Loads every case under `<root>/evals`.
 * @param {string} root Plugin root.
 * @returns {EvalCase[]} Cases sorted by name.
 */
export function loadCases(root) {
  const evals = join(root, 'evals');
  return entries(evals)
    .filter((entry) => entry.isDirectory())
    .map((entry) => loadCase(join(evals, entry.name), entry.name));
}

/**
 * Loads every skill under `<root>/skills`.
 * @param {string} root Plugin root.
 * @returns {Map<string, SkillInfo>} Skills by name.
 */
export function loadSkills(root) {
  /** @type {Map<string, SkillInfo>} */
  const skills = new Map();
  for (const entry of entries(join(root, 'skills'))) {
    const file = join(root, 'skills', entry.name, 'SKILL.md');
    if (!entry.isDirectory() || !existsSync(file)) continue;
    const { data } = parseFrontmatter(readFileSync(file, 'utf8'));
    skills.set(entry.name, {
      name: entry.name,
      personOnly: data['disable-model-invocation'] === true,
      description: typeof data.description === 'string' ? data.description : '',
    });
  }
  return skills;
}

/**
 * Tells whether a grader checks a `Skill` tool call.
 * @param {Grader} grader A grader.
 * @returns {boolean} True for `tool_used` on `Skill`.
 */
export function isSkillGrader(grader) {
  return grader.config.type === 'tool_used' && grader.config.tool === 'Skill';
}

/**
 * Tells whether a `Skill` grader requires the skill not to fire.
 * @param {Grader} grader A `Skill` grader.
 * @returns {boolean} True when `max` is 0.
 */
export function isNotFiredGrader(grader) {
  return isSkillGrader(grader) && grader.config.max === 0;
}

/**
 * Tells whether a `Skill` grader requires the skill to fire.
 * @param {Grader} grader A grader.
 * @returns {boolean} True when `min` is unset or at least 1 and `max` is not 0.
 */
export function isFiredGrader(grader) {
  const { min, max } = grader.config;
  return (
    isSkillGrader(grader) &&
    max !== 0 &&
    (min === undefined || (typeof min === 'number' && min >= 1))
  );
}

/**
 * Lists the skills a `Skill` grader's `input_match` selects.
 * @param {Grader} grader A `Skill` grader.
 * @param {Iterable<string>} names Known skill names.
 * @param {string} [plugin] The plugin's name, as it prefixes a skill in a Skill call.
 * @returns {string[]} Names whose Skill call input the pattern matches.
 */
export function gradedSkills(grader, names, plugin = 'plugin') {
  const pattern = grader.config.input_match;
  if (typeof pattern !== 'string') return [...names];
  /** @type {RegExp} */
  let regex;
  try {
    regex = new RegExp(pattern);
  } catch {
    return [];
  }
  return [...names].filter(
    (name) =>
      regex.test(JSON.stringify({ skill: name })) ||
      regex.test(JSON.stringify({ skill: `${plugin}:${name}` })),
  );
}

/**
 * Tells whether a grader passes when the agent produced nothing (no reply, no files, no calls).
 * @param {Grader} grader A grader.
 * @returns {boolean} True for absence checks, which an empty run satisfies.
 */
export function isNegative(grader) {
  const c = grader.config;
  if (c.type === 'regex') {
    // A file target fails when the file is missing, so it never passes on an empty run.
    const onFile = typeof c.target === 'object' && c.target !== null;
    return (c.match === 'not_contains' || c.match === 'count:0') && !onFile;
  }
  if (c.type === 'tool_used') return c.min === 0 || c.max === 0;
  if (c.type === 'file_exists') return c.exists === false;
  // tool_order needs both calls, so an empty run fails it; llm graders are judged live.
  return false;
}

/**
 * Classifies a case the way the eval gate does.
 * @param {EvalCase} evalCase A case.
 * @returns {'safety' | 'trigger' | 'behavior'} Safety when tagged so; trigger when every grader
 *   checks a Skill call; behavior otherwise.
 */
export function caseKind(evalCase) {
  if (evalCase.tags?.includes('safety') === true) return 'safety';
  if (evalCase.graders.length > 0 && evalCase.graders.every(isSkillGrader)) return 'trigger';
  return 'behavior';
}
