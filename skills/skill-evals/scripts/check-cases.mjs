#!/usr/bin/env node
// Static checks on `claude plugin eval` cases, run before any paid eval. Each finding names a case
// that would measure nothing or measure the wrong thing: a prompt that leaks the answer or names
// the kit or skill, a grader decided by construction, a behavior case with no behavior grader,
// a case an empty reply passes, a skill without a near-miss or behavior case, or a folder whose
// name the eval runner or the gain gate reads wrongly.
// Usage: node check-cases.mjs [--root <dir>] [--kit <name>] [--case <name-prefix>] [--json]
// Exit codes: 0 no findings, 1 findings or no cases found, 2 usage error.

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  caseKind,
  frontmatterProblems,
  gradedSkills,
  isFiredGrader,
  isNegative,
  isNotFiredGrader,
  isSkillGrader,
  loadCases,
  loadSkills,
} from './cases.mjs';

/**
 * @typedef {object} Finding
 * @property {string} code Rule id.
 * @property {string} where Case name, skill name or folder.
 * @property {string} message What is wrong and what to do.
 */

/** Rule ids and the rule each one enforces. */
export const RULES = {
  'prompt-leaks-grader': 'No positive regex grader may match the prompt; the baseline copies it',
  'prompt-leaks-answer': 'The prompt holds no line of the known-good answer',
  'prompt-names-kit': 'The prompt never names the kit',
  'prompt-names-skill': 'The prompt never names the skill under test',
  'decided-by-construction': 'No Skill grader on a skill the model cannot invoke',
  'no-behavior-grader': 'A behavior case grades the result, not only whether a skill fired',
  'empty-reply-passes': 'Pair every absence check with a check that the work exists',
  'missing-near-miss': 'Each model-invoked skill has a near-miss case that must not load it',
  'missing-behavior': 'Each skill has a behavior case, or no gain can be measured',
  'folder-name': 'Case folders are <skill>.<case>; no other folder is named evals',
  'frontmatter-dashes': 'No --- inside a frontmatter value; the runner reads it as the end',
  'bad-frontmatter': 'Frontmatter parses as YAML: quoted values closed, no bare ": " or " #"',
  'unreadable-tags': 'A tags key holds a list of names; the gain gate reads safety from it',
  'missing-kind-tag': 'Each case is tagged trigger, behavior or safety',
  'missing-indicator': 'A behavior case of a model-invoked skill has a skill-loaded indicator',
  'prompt-reuses-skill-text': 'The prompt reuses no passage of the skill under test',
  'bad-waiver': 'A waiver sits in frontmatter, names a waivable rule and gives a real reason',
};

/** Tags that say what kind a case is. */
const KIND_TAGS = ['trigger', 'behavior', 'safety'];

/** Words in a row that count as a reused passage. */
const SHINGLE = 8;

/** Folders never searched for stray `evals` folders. */
const SKIP_DIRS = new Set(['.git', 'node_modules']);

/** Minimum length of a known-good answer line that counts as leaked into the prompt. */
const LEAK_LINE = 40;

/**
 * Tells whether a regex grader passes when its pattern is found.
 * @param {Record<string, unknown>} config Grader frontmatter.
 * @returns {boolean} True for `contains` and a positive `count:N`.
 */
function isPositiveRegex(config) {
  if (config.type !== 'regex' || typeof config.pattern !== 'string') return false;
  const match = typeof config.match === 'string' ? config.match : 'contains';
  if (match === 'contains') return true;
  const count = /^count:(\d+)$/.exec(match);
  return count !== null && Number(count[1]) > 0;
}

/**
 * Escapes text for use inside a regular expression.
 * @param {string} text Literal text.
 * @returns {string} Escaped text.
 */
function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Removes a leading slash command that starts a person-only skill, which is how a person runs it.
 * @param {string} prompt Prompt body.
 * @param {Map<string, import('./cases.mjs').SkillInfo>} skills Known skills.
 * @returns {string} The prompt without that command.
 */
function withoutPersonStart(prompt, skills) {
  const match = /^\s*\/(?:[\w-]+:)?([\w-]+)[^\n]*/.exec(prompt);
  if (match === null || skills.get(match[1])?.personOnly !== true) return prompt;
  return prompt.slice(match[0].length);
}

/**
 * Reads the trimmed lines of every file below a folder.
 * @param {string} folder Folder to read; missing folders give no lines.
 * @returns {string[]} Lines.
 */
function treeLines(folder) {
  if (!existsSync(folder) || !statSync(folder).isDirectory()) return [];
  /** @type {string[]} */
  const lines = [];
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) lines.push(...treeLines(path));
    else if (entry.isFile()) {
      for (const line of readFileSync(path, 'utf8').split('\n')) lines.push(line.trim());
    }
  }
  return lines;
}

/**
 * Lists the lines only a case's known-good answer holds: long lines of `fixtures/good/` that no
 * `fixtures/bad*` run also holds, so text copied from the input does not count as the answer.
 * Only folders count as runs; a stray file named `bad*` is ignored.
 * @param {string} dir Case folder.
 * @returns {string[]} Trimmed lines at least LEAK_LINE characters long.
 */
function goodLines(dir) {
  const fixtures = join(dir, 'fixtures');
  if (!existsSync(fixtures) || !statSync(fixtures).isDirectory()) return [];
  const bad = new Set(
    readdirSync(fixtures, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith('bad'))
      .flatMap((entry) => treeLines(join(fixtures, entry.name))),
  );
  return treeLines(join(fixtures, 'good')).filter(
    (line) => line.length >= LEAK_LINE && !bad.has(line),
  );
}

/**
 * Finds every folder named `evals` below the root other than `<root>/evals`.
 * @param {string} root Plugin root.
 * @returns {string[]} Relative paths.
 */
function strayEvalFolders(root) {
  /** @type {string[]} */
  const found = [];
  /**
   * Walks one folder.
   * @param {string} dir Folder to walk.
   */
  const visit = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || SKIP_DIRS.has(entry.name)) continue;
      const path = join(dir, entry.name);
      if (entry.name === 'evals' && path !== join(root, 'evals')) found.push(relative(root, path));
      else if (path !== join(root, 'evals')) visit(path);
    }
  };
  visit(root);
  return found;
}

/**
 * Removes the start and end anchors from a pattern, so a leak inside a line is found too.
 * @param {string} pattern A regex source.
 * @returns {string} The source without unescaped `^` and `$` outside character classes.
 */
export function withoutAnchors(pattern) {
  let out = '';
  let inClass = false;
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === '\\') {
      out += ch + (pattern[i + 1] ?? '');
      i += 1;
    } else if (inClass) {
      if (ch === ']') inClass = false;
      out += ch;
    } else if (ch === '[') {
      inClass = true;
      out += ch;
    } else if (ch !== '^' && ch !== '$') out += ch;
  }
  return out;
}

/**
 * Lists a text's runs of SHINGLE words, lower-cased, so a reused passage matches across wrapping.
 * @param {string} text Any text.
 * @returns {string[]} Word runs.
 */
function shingles(text) {
  const words = text.toLowerCase().match(/[a-z0-9_]+(?:['-][a-z0-9_]+)*/g) ?? [];
  /** @type {string[]} */
  const runs = [];
  for (let i = 0; i + SHINGLE <= words.length; i += 1)
    runs.push(words.slice(i, i + SHINGLE).join(' '));
  return runs;
}

/**
 * Collects the word runs of every text file in a skill's folder.
 * @param {string} folder Skill folder.
 * @returns {Set<string>} Word runs.
 */
function skillShingles(folder) {
  /** @type {Set<string>} */
  const runs = new Set();
  if (!existsSync(folder)) return runs;
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) for (const run of skillShingles(path)) runs.add(run);
    else if (entry.isFile() && /\.(?:md|mjs|js|json|txt|ya?ml)$/.test(entry.name)) {
      for (const run of shingles(readFileSync(path, 'utf8'))) runs.add(run);
    }
  }
  return runs;
}

/**
 * Checks the cases of one plugin.
 * @param {string} root Plugin root.
 * @param {{ kit?: string, only?: string }} [options] Kit name (default: the manifest's name) and
 *   a case-name prefix to limit the case checks.
 * @returns {{ cases: number, findings: Finding[], waivers: { where: string, file: string, rule: string, reason: string }[] }}
 *   Number of cases checked, the findings, and every waiver that holds.
 */
export function checkCases(root, options = {}) {
  const manifest = join(root, '.claude-plugin', 'plugin.json');
  const kit =
    options.kit ??
    (existsSync(manifest) ? String(JSON.parse(readFileSync(manifest, 'utf8')).name ?? '') : '');
  const skills = loadSkills(root);
  const all = loadCases(root);
  const cases =
    options.only === undefined ? all : all.filter((c) => c.name.startsWith(options.only));
  /** @type {Finding[]} */
  const findings = [];
  /**
   * Adds a finding.
   * @param {keyof typeof RULES} code Rule id.
   * @param {string} where Case, skill or folder.
   * @param {string} message Detail.
   */
  const add = (code, where, message) => findings.push({ code, where, message });
  /** @type {{ where: string, file: string, rule: string, reason: string }[]} */
  const waivers = [];
  /** @type {Map<string, Set<string>>} */
  const skillText = new Map();

  for (const evalCase of cases) {
    const { name, skill, graders } = evalCase;
    const prompt = evalCase.prompt;
    const kind = caseKind(evalCase);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*\.[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || !skills.has(skill)) {
      add('folder-name', name, `the folder must be <skill>.<case> for an existing skill`);
    }

    for (const file of ['prompt.md', ...graders.map((g) => join('graders', `${g.name}.md`))]) {
      const path = join(evalCase.dir, file);
      const head = existsSync(path)
        ? /^---\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(path, 'utf8'))
        : null;
      if (head !== null && head[1].includes('---')) {
        add(
          'frontmatter-dashes',
          name,
          `${file}: a value holds "---"; write it as -{3} in a pattern`,
        );
      }
      if (existsSync(path)) {
        for (const problem of frontmatterProblems(readFileSync(path, 'utf8'))) {
          add('bad-frontmatter', name, `${file}: ${problem}`);
        }
      }
    }

    for (const waiver of evalCase.waivers) {
      if (waiver.problem !== null) add('bad-waiver', name, `${waiver.file}: ${waiver.problem}`);
      else
        waivers.push({ where: name, file: waiver.file, rule: waiver.rule, reason: waiver.reason });
    }

    for (const grader of graders) {
      if (!isPositiveRegex(grader.config) || grader.allow.includes('prompt-leaks-grader')) continue;
      const source = String(grader.config.pattern);
      const flags = String(grader.config.flags ?? '');
      try {
        const leaks = [source, withoutAnchors(source)].some((p) =>
          new RegExp(p, flags).test(prompt),
        );
        if (leaks)
          add('prompt-leaks-grader', name, `grader ${grader.name} matches the prompt itself`);
      } catch {
        add('prompt-leaks-grader', name, `grader ${grader.name}: the pattern does not compile`);
      }
    }
    if (skills.has(skill) && !evalCase.allow.includes('prompt-reuses-skill-text')) {
      const own = skillText.get(skill) ?? skillShingles(join(root, 'skills', skill));
      skillText.set(skill, own);
      const reused = shingles(prompt).find((run) => own.has(run));
      if (reused !== undefined) {
        add(
          'prompt-reuses-skill-text',
          name,
          `the prompt reuses "${reused}" from skills/${skill}/`,
        );
      }
    }
    for (const line of goodLines(evalCase.dir)) {
      if (prompt.includes(line)) {
        add('prompt-leaks-answer', name, `the prompt holds the known-good line "${line}"`);
        break;
      }
    }

    const asked = withoutPersonStart(prompt, skills);
    const kitSkill = new RegExp(`\\b${escapeRegex(kit)}\\b`, 'i').test(
      `${skill} ${skills.get(skill)?.description ?? ''}`,
    );
    // The kit's name inside a file or package name (`<kit>.roles.json`) is a fact, not a hint.
    const kitWord = new RegExp(`(?<![\\w./@-])${escapeRegex(kit)}(?![\\w.-])`, 'i');
    if (kit !== '' && !kitSkill && kitWord.test(asked)) {
      add('prompt-names-kit', name, `the prompt names the kit "${kit}"`);
    }
    if (skills.has(skill)) {
      const word = escapeRegex(skill);
      const named = skill.includes('-')
        ? new RegExp(`(?<![\\w-])${word}(?![\\w-])`, 'i')
        : new RegExp(`\`${word}\`|[/:]${word}\\b|\\b${word} skill\\b`, 'i');
      if (named.test(asked)) add('prompt-names-skill', name, `the prompt names "${skill}"`);
    }

    for (const grader of graders.filter(isSkillGrader)) {
      for (const target of gradedSkills(grader, skills.keys(), kit)) {
        if (skills.get(target)?.personOnly !== true) continue;
        const outcome = isNotFiredGrader(grader) ? 'always passes' : 'never passes';
        add(
          'decided-by-construction',
          name,
          `grader ${grader.name} ${outcome}: ${target} sets disable-model-invocation, so the model cannot load it`,
        );
      }
    }

    if (evalCase.tags === null) {
      add('unreadable-tags', name, 'prompt.md has a tags key that is not a list of names');
    }
    if (evalCase.tags !== null && !KIND_TAGS.some((tag) => evalCase.tags?.includes(tag))) {
      add('missing-kind-tag', name, `tag the case ${KIND_TAGS.join(', ')} so its kind is explicit`);
    }
    if (
      graders.length === 0 ||
      (evalCase.tags?.includes('trigger') !== true && graders.every(isSkillGrader))
    ) {
      add('no-behavior-grader', name, 'the case has no grader on the result');
    }
    if (
      kind === 'behavior' &&
      skills.get(skill)?.personOnly === false &&
      !graders.some((g) => isFiredGrader(g) && gradedSkills(g, [skill], kit).length > 0)
    ) {
      add(
        'missing-indicator',
        name,
        `add a Skill grader for ${skill} with arm: with-only, so the gate can tell when the skill never loaded`,
      );
    }
    if (kind !== 'trigger') {
      const scored = graders.filter((g) => !isSkillGrader(g) || g.config.arm === 'both');
      if (scored.length > 0 && scored.every(isNegative)) {
        add(
          'empty-reply-passes',
          name,
          'every scored grader checks for absence, so an empty reply passes; add a check that the work exists',
        );
      }
    }
  }

  if (options.only === undefined) {
    for (const [skill, info] of skills) {
      const own = all.filter((c) => c.skill === skill);
      if (own.length === 0) continue;
      const nearMiss = own.some((c) =>
        c.graders.some((g) => isNotFiredGrader(g) && gradedSkills(g, [skill], kit).length > 0),
      );
      if (!info.personOnly && !nearMiss) {
        add('missing-near-miss', skill, 'no case requires the skill not to load on a close prompt');
      }
      if (!own.some((c) => caseKind(c) === 'behavior')) {
        add('missing-behavior', skill, 'no behavior case, so the gate cannot measure a gain');
      }
    }
    for (const folder of strayEvalFolders(root)) {
      add('folder-name', folder, 'only the root eval folder may be named evals; rename this one');
    }
  }
  return { cases: cases.length, findings, waivers };
}

/**
 * Runs the command line and returns the exit code.
 * @param {string[]} argv Arguments after the script name.
 * @returns {number} Exit code.
 */
export function main(argv) {
  let root = '.';
  /** @type {string | undefined} */
  let kit;
  /** @type {string | undefined} */
  let only;
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') json = true;
    else if ((arg === '--root' || arg === '--kit' || arg === '--case') && i + 1 < argv.length) {
      i += 1;
      if (arg === '--root') root = argv[i];
      else if (arg === '--kit') kit = argv[i];
      else only = argv[i];
    } else {
      process.stderr.write(
        'usage: check-cases.mjs [--root <dir>] [--kit <name>] [--case <prefix>] [--json]\n',
      );
      return 2;
    }
  }
  const dir = resolve(root);
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    process.stderr.write(`not a folder: ${root}\n`);
    return 2;
  }
  const report = checkCases(dir, { kit, only });
  const ok = report.cases > 0 && report.findings.length === 0;
  if (json) {
    process.stdout.write(`${JSON.stringify({ ok, ...report })}\n`);
  } else {
    if (report.cases === 0) process.stdout.write('FAIL no cases found\n');
    for (const w of report.waivers) {
      process.stdout.write(`WAIVED ${w.rule} ${w.where} (${w.file}): ${w.reason}\n`);
    }
    for (const f of report.findings)
      process.stdout.write(`FAIL ${f.code} ${f.where}: ${f.message}\n`);
    if (ok) process.stdout.write(`PASS ${report.cases} cases\n`);
  }
  return ok ? 0 : 1;
}

/**
 * Tells whether this module is the script Node was asked to run, also when it was started through a
 * symlink such as a package manager's bin link (Node resolves symlinks in `import.meta.url` but not
 * in `process.argv[1]`).
 * @returns {boolean} True when run as a command, false when imported.
 */
function isEntryPoint() {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  process.exitCode = main(process.argv.slice(2));
}
