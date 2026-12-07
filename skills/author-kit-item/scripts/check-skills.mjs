#!/usr/bin/env node
// Validates every skills/<name>/SKILL.md against the atelier skill rules.
// Usage: node check-skills.mjs [--root <dir>] [--json]
// Exit codes: 0 every skill passes, 1 at least one failure, 2 usage error or no skills folder.

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, posix, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Limits from the skill rules. */
export const LIMITS = { maxLines: 200, maxBytes: 20000, maxDescription: 1023, maxName: 64 };

/** The hub skill whose routing table must list every other skill. */
export const HUB_SKILL = 'using-atelier';

/** Machine-wide top folders that a skill must not name, unless a waiver allows some of them. */
export const SYSTEM_FOLDERS = ['tmp', 'etc', 'var', 'opt', 'usr', 'private', 'mnt', 'srv'];

/**
 * Builds the pattern that flags a path starting at one of the given top folders.
 * @param {string[]} folders Top folder names.
 * @returns {RegExp} The pattern.
 */
function systemFolderPattern(folders) {
  return new RegExp(`(^|[\\s"'\`(=])\\/(?:${folders.join('|')})\\/`, 'm');
}

/** Text patterns that point at a personal, home or machine-wide path. */
export const PATH_PATTERNS = [
  { name: 'home shorthand', pattern: /(^|[\s"'`(=])~[\\/]/m },
  { name: 'home variable', pattern: /\$\{?HOME\}?|%USERPROFILE%|%APPDATA%|%HOMEPATH%/ },
  {
    // A home folder anywhere in a path: /home/x, /var/home/x, /mnt/c/Users/x; and /root/ at the start.
    name: 'user folder',
    pattern: /(^|[^\w.-])(?:\/[\w.-]+)*\/(?:home|Users)\/|(^|[^\w.-])\/root\//m,
  },
  { name: 'system folder', pattern: systemFolderPattern(SYSTEM_FOLDERS) },
  { name: 'Windows drive', pattern: /(^|[^\w])[A-Za-z]:\\/m },
];

/** Folders a `server-paths` waiver allows: paths under them, after `.` and `..` are resolved. */
export const SERVER_PATH_PREFIXES = ['/etc', '/usr', '/var', '/srv', '/run'];

/** Single files a `server-paths` waiver allows: sinks that hold nothing. */
export const SERVER_PATH_FILES = ['/dev/null'];

/**
 * Finds the first absolute path outside the server allowlist. Every `/` that starts a path counts,
 * whatever comes before it (`>`, `:`, `=`, a quote), except inside a URL, after a word character
 * (a relative path such as `infra/etc`), after `}` or `$` (a templated prefix), in a closing tag
 * (`</zone>`) or after a `<placeholder>`. A first segment must start with a word character or
 * with `.` and another character of a name, so a regex such as `(/.*)` is no path. Each path is resolved first, so `/etc/../tmp/x` reads as `/tmp/x`.
 * @param {string} text Markdown text.
 * @returns {string | null} The first path that is not allowed, resolved, or null.
 */
export function findDisallowedServerPath(text) {
  const withoutUrls = text.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s)>\]'"`]*/gi, ' ');
  for (const match of withoutUrls.matchAll(/(?<![\w.~$}-]|<[\w-]+>)\/[^\s'"`<>|(){}[\],;]*/g)) {
    const raw = match[0].replace(/[.:!?]+$/, '');
    const at = match.index ?? 0;
    // A closing tag (`</zone>`) is one segment between `<` and `>`; an input redirect is not.
    const after = withoutUrls[at + match[0].length];
    if (withoutUrls[at - 1] === '<' && after === '>' && /^\/[\w-]+$/.test(raw)) continue;
    if (!/^\/(?:\w|\.[\w.])/.test(raw)) continue;
    const path = posix.normalize(raw);
    if (path === '/') continue;
    const allowed =
      SERVER_PATH_FILES.includes(path) ||
      SERVER_PATH_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
    if (!allowed) return path;
  }
  return null;
}

/**
 * Rules a skill may waive with a `# allow: <rule> <reason>` line in its SKILL.md frontmatter.
 * `server-paths` is for skills that configure a server, whose text must name the target host's
 * folders. It replaces the system folder pattern with an allowlist: every absolute path must sit
 * under one of SERVER_PATH_PREFIXES (`/var/tmp/` included) or be one of SERVER_PATH_FILES. Home
 * folders stay flagged by their own pattern.
 */
export const SKILL_WAIVERS = new Map([
  [
    'server-paths',
    {
      replaces: 'system folder',
      find: findDisallowedServerPath,
    },
  ],
]);

/** Install profiles a skill may name in its `# profiles:` frontmatter line, besides `optional`. */
export const SKILL_PROFILES = ['platform', 'app-ts', 'app-python', 'ops'];

/**
 * Checks the `# profiles:` comment lines of a skill's frontmatter, which `atelier install` reads.
 * A skill without the line is core; a misspelt line would silently make it core, so any comment
 * that starts like the marker must be exactly `# profiles: <names>`.
 * @param {string} head The frontmatter text.
 * @returns {string[]} Problems, one line each.
 */
export function checkProfileLines(head) {
  const lines = head.split(/\r?\n/).filter((line) => /^#\s*profiles?\b/i.test(line));
  /** @type {string[]} */
  const problems = [];
  if (lines.length > 1) problems.push('more than one "# profiles:" line');
  for (const line of lines) {
    const match = /^# profiles: (\S.*)$/.exec(line);
    if (match === null) {
      problems.push(`write the line as "# profiles: <names>", not "${line}"`);
      continue;
    }
    const names = match[1].trim().split(/\s+/);
    if (names.length === 1 && names[0] === 'optional') continue;
    const unknown = names.filter((name) => !SKILL_PROFILES.includes(name));
    if (unknown.length > 0) {
      problems.push(
        `unknown profile ${unknown.join(', ')}; use ${SKILL_PROFILES.join(', ')}, or "optional" alone`,
      );
    }
  }
  return problems;
}

/** Shortest reason a waiver must give. */
const MIN_WAIVER_REASON = 10;

/** Claude Code tool names, flagged when written as code or as "the <name> tool". */
const CLAUDE_TOOLS =
  'Read|Write|Edit|MultiEdit|Bash|PowerShell|Grep|Glob|WebFetch|WebSearch|Agent|Task|TodoWrite|NotebookEdit';

/** Tool names that tie skill text to one host; skills name actions instead. */
export const HOST_TOOL_PATTERNS = [
  {
    name: 'Claude Code',
    pattern: new RegExp(`\`(?:${CLAUDE_TOOLS})\`|\\b(?:${CLAUDE_TOOLS}) tool\\b`),
  },
  {
    name: 'Antigravity',
    pattern:
      /\b(?:read_file|write_file|edit_file|view_file|write_to_file|run_command|invoke_subagent|call_mcp_tool|read_url)\b/,
  },
];

/**
 * @typedef {object} Failure
 * @property {string} skill Skill folder name.
 * @property {string} file Path relative to the root.
 * @property {string} code Stable failure code.
 * @property {string} message One line for people.
 */

/**
 * @typedef {object} Frontmatter
 * @property {Map<string, string>} values Parsed top-level values.
 * @property {string[]} problems YAML traps and syntax problems found.
 */

/**
 * Parses the simple YAML subset that skill frontmatter uses, and reports traps that make
 * installers drop a skill silently (an unquoted `: ` or ` #` in a plain value).
 * @param {string} block The text between the opening and closing `---` lines.
 * @returns {Frontmatter} Values and problems.
 */
export function parseFrontmatter(block) {
  /** @type {Map<string, string>} */
  const values = new Map();
  /** @type {string[]} */
  const problems = [];
  const lines = block.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    if (/^\t/.test(line)) {
      problems.push(`line ${i + 2}: tabs are not allowed in YAML indentation`);
      continue;
    }
    const match = /^([A-Za-z0-9_-]+):(?:\s+(.*))?$/.exec(line);
    if (match === null) {
      problems.push(`line ${i + 2}: expected "key: value", got "${line.trim()}"`);
      continue;
    }
    const key = match[1];
    let raw = (match[2] ?? '').trim();
    if (values.has(key)) problems.push(`key "${key}" appears twice`);
    const continuation = [];
    while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) {
      i += 1;
      continuation.push(lines[i].trim());
    }
    if (raw === '') {
      if (continuation.length > 0 && continuation.every((item) => item.startsWith('- '))) {
        values.set(key, continuation.map((item) => item.slice(2).trim()).join(', '));
      } else if (continuation.length > 0) {
        problems.push(
          `key "${key}": nested values are not supported; keep frontmatter flat or use a "- " list`,
        );
      } else {
        values.set(key, '');
      }
      continue;
    }
    if (raw.startsWith('>') || raw.startsWith('|')) {
      values.set(key, continuation.join(raw.startsWith('|') ? '\n' : ' '));
      continue;
    }
    if (continuation.length > 0) raw = [raw, ...continuation].join(' ');
    if (raw.startsWith('"')) {
      try {
        values.set(key, JSON.parse(raw));
      } catch {
        problems.push(`key "${key}": the double-quoted value is not closed or has a bad escape`);
      }
      continue;
    }
    if (raw.startsWith("'")) {
      if (!/^'(?:[^']|'')*'$/.test(raw)) {
        problems.push(`key "${key}": the single-quoted value is not closed`);
        continue;
      }
      values.set(key, raw.slice(1, -1).replaceAll("''", "'"));
      continue;
    }
    if (raw.startsWith('[') || raw.startsWith('{')) {
      const close = raw.startsWith('[') ? ']' : '}';
      if (!raw.endsWith(close)) {
        problems.push(`key "${key}": the "${raw[0]}" value is not closed with "${close}"`);
        continue;
      }
      values.set(key, raw);
      continue;
    }
    if (/^[*&!%@`]/.test(raw)) {
      problems.push(`key "${key}": a plain value cannot start with "${raw[0]}"; quote it`);
    }
    if (raw.includes(': ') || raw.includes(' #')) {
      problems.push(`key "${key}": the value has an unquoted ": " or " #"; quote the value`);
    }
    values.set(key, raw);
  }
  return { values, problems };
}

/**
 * Lists every file below a folder, recursively.
 * @param {string} dir Folder to walk.
 * @returns {string[]} Absolute file paths.
 */
function walk(dir) {
  /** @type {string[]} */
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(path));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

/**
 * Removes fenced code blocks and inline code, which hold examples rather than links.
 * @param {string} text Markdown.
 * @returns {string} Markdown without code.
 */
function stripCode(text) {
  return text.replace(/^(```|~~~)[\s\S]*?^\1[^\n]*$/gm, '').replace(/`[^`\n]*`/g, '');
}

/**
 * Finds link targets in Markdown, inline and reference style.
 * @param {string} text Markdown.
 * @returns {string[]} Link targets as written.
 */
export function findLinks(text) {
  const prose = stripCode(text);
  /** @type {string[]} */
  const targets = [];
  for (const match of prose.matchAll(/!?\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
    targets.push(match[1]);
  }
  for (const match of prose.matchAll(/^\s{0,3}\[[^\]]+\]:\s*<?(\S+?)>?(?:\s|$)/gm)) {
    targets.push(match[1]);
  }
  return targets;
}

/**
 * Checks the Markdown files of one skill for personal paths and broken links.
 * @param {string} root Repository root.
 * @param {string} skillDir Absolute path of the skill folder.
 * @param {string} skill Skill folder name.
 * @param {string[]} [allowed] Rules the skill waived in its frontmatter.
 * @returns {Failure[]} Failures found.
 */
function checkMarkdown(root, skillDir, skill, allowed = []) {
  /** @type {Failure[]} */
  const failures = [];
  /** @type {{ name: string, find: (text: string) => string | null }[]} */
  const patterns = PATH_PATTERNS.map((entry) => {
    const waiver = allowed
      .map((rule) => SKILL_WAIVERS.get(rule))
      .find((w) => w !== undefined && w.replaces === entry.name);
    if (waiver !== undefined)
      return { name: `${entry.name} (outside the allowlist)`, find: waiver.find };
    return {
      name: entry.name,
      find: (/** @type {string} */ text) => (entry.pattern.test(text) ? '' : null),
    };
  });
  for (const file of walk(skillDir).filter((path) => path.endsWith('.md'))) {
    const text = readFileSync(file, 'utf8');
    const rel = relative(root, file);
    for (const { name, find } of patterns) {
      const found = find(text);
      if (found !== null) {
        failures.push({
          skill,
          file: rel,
          code: 'personal-path',
          message: `contains a ${name} path${found === '' ? '' : ` (${found})`}`,
        });
      }
    }
    for (const { name, pattern } of HOST_TOOL_PATTERNS) {
      const found = pattern.exec(text);
      if (found !== null) {
        failures.push({
          skill,
          file: rel,
          code: 'host-tool-name',
          message: `names the ${name} tool ${found[0]}; name the action instead ("read the file")`,
        });
      }
    }
    for (const target of findLinks(text)) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('#')) continue;
      if (target.startsWith('/') || target.startsWith('\\')) {
        failures.push({
          skill,
          file: rel,
          code: 'link-absolute',
          message: `link "${target}" is absolute`,
        });
        continue;
      }
      let path = target.split('#')[0].split('?')[0];
      try {
        path = decodeURI(path);
      } catch {
        // Keep the raw target; the existence check reports it.
      }
      const resolved = resolve(dirname(file), path);
      const inside = relative(skillDir, resolved);
      if (inside === '..' || inside.startsWith(`..${sep}`)) {
        failures.push({
          skill,
          file: rel,
          code: 'link-outside-skill',
          message: `link "${target}" leaves the skill folder; name other skills instead of linking them`,
        });
      } else if (!existsSync(resolved)) {
        failures.push({
          skill,
          file: rel,
          code: 'link-broken',
          message: `link "${target}" does not resolve`,
        });
      }
    }
  }
  return failures;
}

/**
 * Checks one skill's SKILL.md.
 * @param {string} root Repository root.
 * @param {string} skill Skill folder name.
 * @returns {Failure[]} Failures found.
 */
function checkSkill(root, skill) {
  const skillDir = join(root, 'skills', skill);
  const file = join(skillDir, 'SKILL.md');
  const rel = relative(root, file);
  /** @type {Failure[]} */
  const failures = [];
  /**
   * Records one failure for this skill's SKILL.md.
   * @param {string} code Stable failure code.
   * @param {string} message One line for people.
   * @returns {void}
   */
  const fail = (code, message) => {
    failures.push({ skill, file: rel, code, message });
  };
  if (!existsSync(file)) {
    fail('skill-file-missing', 'the folder has no SKILL.md');
    return failures;
  }
  const text = readFileSync(file, 'utf8');
  const bytes = Buffer.byteLength(text, 'utf8');
  const lines = text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
  if (lines > LIMITS.maxLines)
    fail('too-many-lines', `${lines} lines; the limit is ${LIMITS.maxLines}`);
  if (bytes > LIMITS.maxBytes)
    fail('too-many-bytes', `${bytes} bytes; the limit is ${LIMITS.maxBytes}`);

  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?(?:\n|$)/.exec(text);
  if (match === null) {
    fail('frontmatter-missing', 'SKILL.md must start with a --- frontmatter block');
  } else {
    const body = text.slice(match[0].length);
    if (body.trim() === '') fail('body-empty', 'SKILL.md has frontmatter but no instructions');
    else {
      const headings = [...stripCode(body).matchAll(/^##\s+(.+?)\s*$/gm)].map(
        (heading) => heading[1],
      );
      if (headings.length === 0 || !/^check\b/i.test(headings[headings.length - 1])) {
        fail(
          'check-section-missing',
          'the last "## " section must be "## Check", a check that can fail',
        );
      }
    }
    const { values, problems } = parseFrontmatter(match[1]);
    for (const problem of problems) fail('frontmatter-yaml', problem);
    const name = values.get('name');
    if (name === undefined || name === '') fail('name-missing', 'frontmatter has no "name"');
    else {
      if (name !== skill)
        fail('name-mismatch', `name "${name}" does not match the folder "${skill}"`);
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || name.length > LIMITS.maxName) {
        fail(
          'name-format',
          `name "${name}" must be kebab-case and at most ${LIMITS.maxName} characters`,
        );
      }
    }
    const description = values.get('description');
    if (description === undefined || description.trim() === '') {
      fail('description-missing', 'frontmatter has no "description"');
    } else {
      if (description.length > LIMITS.maxDescription) {
        fail('description-too-long', `${description.length} characters; it must be under 1,024`);
      }
      if (/^(?:I|I'm|You|We|My|Our)\b/.test(description.trim())) {
        fail(
          'description-person',
          'write the description in the third person ("Writes ...", "Checks ...")',
        );
      }
    }
  }
  /** @type {string[]} */
  const allowed = [];
  const head = match === null ? '' : match[1];
  for (const waiver of head.matchAll(/^#\s*allow:\s*([\w-]+)[ \t]*(.*)$/gm)) {
    if (!SKILL_WAIVERS.has(waiver[1])) fail('bad-waiver', `rule ${waiver[1]} cannot be waived`);
    else if (waiver[2].trim().length < MIN_WAIVER_REASON) {
      fail('bad-waiver', `the reason must be at least ${MIN_WAIVER_REASON} characters`);
    } else allowed.push(waiver[1]);
  }
  for (const problem of checkProfileLines(head)) fail('bad-profiles', problem);
  failures.push(...checkMarkdown(root, skillDir, skill, allowed));
  return failures;
}

/**
 * Checks that the hub skill's table lists every skill, and that every skill has an eval case.
 * @param {string} root Repository root.
 * @param {string[]} skills Skill folder names.
 * @returns {Failure[]} Failures found.
 */
function checkCrossLinks(root, skills) {
  /** @type {Failure[]} */
  const failures = [];
  const hubFile = join(root, 'skills', HUB_SKILL, 'SKILL.md');
  if (existsSync(hubFile)) {
    const hub = readFileSync(hubFile, 'utf8');
    for (const skill of skills) {
      if (!new RegExp(`^\\|\\s*\`${skill}\`\\s*\\|`, 'm').test(hub)) {
        failures.push({
          skill,
          file: relative(root, hubFile),
          code: 'routing-row-missing',
          message: `the ${HUB_SKILL} table has no row for \`${skill}\``,
        });
      }
    }
  }
  const evalsDir = join(root, 'evals');
  const hasEvals = existsSync(evalsDir) && statSync(evalsDir).isDirectory();
  const cases = (hasEvals ? readdirSync(evalsDir, { withFileTypes: true }) : []).filter(
    (entry) =>
      entry.isDirectory() &&
      (existsSync(join(evalsDir, entry.name, 'prompt.md')) ||
        existsSync(join(evalsDir, entry.name, 'case.yaml'))),
  );
  for (const skill of skills) {
    const own = cases.filter((entry) => entry.name.startsWith(`${skill}.`));
    if (own.length === 0) {
      failures.push({
        skill,
        file: 'evals',
        code: 'eval-missing',
        message: `no eval case in evals/${skill}.<case>/`,
      });
    }
    for (const entry of own) {
      const caseDir = join(evalsDir, entry.name);
      const gradersDir = join(caseDir, 'graders');
      const graderFiles =
        existsSync(gradersDir) && statSync(gradersDir).isDirectory()
          ? readdirSync(gradersDir).filter((name) => name.endsWith('.md'))
          : [];
      const caseYaml = join(caseDir, 'case.yaml');
      const yamlGraders = existsSync(caseYaml) && /^graders:/m.test(readFileSync(caseYaml, 'utf8'));
      if (graderFiles.length === 0 && !yamlGraders) {
        failures.push({
          skill,
          file: relative(root, caseDir),
          code: 'eval-graders-missing',
          message: 'the case has no graders/<check>.md and no graders in case.yaml',
        });
      }
    }
  }
  return failures;
}

/**
 * Checks every skill under `<root>/skills`.
 * @param {string} root Repository root.
 * @returns {{ ok: boolean, skills: string[], failures: Failure[] }} The result.
 */
export function checkSkills(root) {
  const skillsDir = join(root, 'skills');
  const skills = readdirSync(skillsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const failures = skills.flatMap((skill) => checkSkill(root, skill));
  failures.push(...checkCrossLinks(root, skills));
  if (skills.length === 0) {
    failures.push({
      skill: '',
      file: 'skills',
      code: 'no-skills',
      message: 'no skill folders found',
    });
  }
  return { ok: failures.length === 0, skills, failures };
}

/**
 * Runs the command line and returns the exit code.
 * @param {string[]} argv Arguments after the script name.
 * @returns {number} Exit code.
 */
export function main(argv) {
  let root = process.cwd();
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--json') json = true;
    else if (argv[i] === '--root' && argv[i + 1] !== undefined) root = resolve(argv[++i]);
    else {
      process.stderr.write('usage: check-skills.mjs [--root <dir>] [--json]\n');
      return 2;
    }
  }
  if (!existsSync(join(root, 'skills'))) {
    process.stderr.write(`no skills folder in ${root}\n`);
    return 2;
  }
  const result = checkSkills(root);
  if (json) {
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } else {
    for (const skill of result.skills) {
      const own = result.failures.filter((failure) => failure.skill === skill);
      if (own.length === 0) process.stdout.write(`PASS ${skill}\n`);
      for (const failure of own) {
        process.stdout.write(
          `FAIL ${skill} ${failure.code} (${failure.file}): ${failure.message}\n`,
        );
      }
    }
    const count = result.failures.length;
    process.stdout.write(
      `${result.skills.length} skills checked, ${count} failure${count === 1 ? '' : 's'}\n`,
    );
  }
  return result.ok ? 0 : 1;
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
