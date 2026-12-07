#!/usr/bin/env node
// Renders a design draft and its research drafts into one self-contained DESIGN.html, then checks
// the page: every code fence names a known language, every local link resolves, and no script
// loads from elsewhere. Code is highlighted at build time, so the page needs no script to read.
// Usage: node render.mjs --config <design.json> --out <DESIGN.html> [--src <drafts-folder>] [--json]
//   --src defaults to the folder that holds the config file.
// Needs marked and highlight.js, installed in the project as pinned dev dependencies.
// Exit codes: 0 rendered and every check passed, 1 a check failed (nothing written),
// 2 usage error, unreadable or invalid config, or a missing dependency.

import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

/** Versions this script was tested with; newer stable versions should work. */
export const TESTED_WITH = { marked: '18.4.0', 'highlight.js': '11.12.0' };

/** Labels shown above code blocks, by fence language. */
const LANG_LABEL = {
  ts: 'TypeScript',
  typescript: 'TypeScript',
  json: 'JSON',
  jsonc: 'JSON',
  bash: 'Shell',
  sh: 'Shell',
  console: 'Shell',
  yaml: 'YAML',
  markdown: 'Markdown',
  text: 'Text',
  js: 'JavaScript',
  javascript: 'JavaScript',
};

/** Fence languages that highlight.js knows under another name. */
const HLJS_NAME = { console: 'bash', jsonc: 'json' };

/** Ids the page template uses; no area may take one, and no heading may repeat one. */
export const RESERVED_IDS = ['design', 'research-part', 'research', 'areas'];

/** Default texts; a config may override any of them. */
const DEFAULT_TEXT = {
  designGroup: 'Design',
  researchGroup: 'Research',
  overviewLink: 'Overview',
  areasHeading: 'Areas',
  areasNote:
    'Each area opens on click. Links in the design and the table above open the right one.',
  footer:
    'One page per design: the design first, its research below. Code is highlighted when the page is built, so the page loads no scripts from elsewhere.',
};

/**
 * @typedef {object} Failure
 * @property {string} code Stable code, such as fence-language-missing or link-broken.
 * @property {string} message One line for people.
 */

/**
 * @typedef {object} Replacement
 * @property {string} from Exact text in the draft; it must occur exactly once.
 * @property {string} to Text that replaces it.
 */

/**
 * @typedef {object} MetaChip
 * @property {string} label Short label, such as "Status".
 * @property {string} value Its value.
 * @property {string} [tone] "warn" to highlight the chip.
 */

/**
 * @typedef {object} DesignConfig
 * @property {string} title Page title and H1.
 * @property {string} lede One or two sentences under the title.
 * @property {string} eyebrow Small line above the title, such as "owner/repo · design".
 * @property {string} brand Name at the top of the contents rail.
 * @property {string} [path] Page path shown in the rail; defaults to the output path.
 * @property {MetaChip[]} meta Chips under the lede.
 * @property {string} [design] Design draft file name, relative to the drafts folder.
 * @property {{ overview: string, areas: string[] }} [research] Overview draft and area drafts
 *   (area names are file names without `.md`).
 * @property {Record<string, Replacement[]>} replace Text replacements per draft file name.
 * @property {Partial<typeof DEFAULT_TEXT>} text Overrides for the default texts.
 */

/**
 * The parts of a Marked instance this script uses.
 * @typedef {object} MarkedInstance
 * @property {(extension: object) => void} use Adds a renderer.
 * @property {(md: string) => Array<{ type: string, depth?: number, raw: string }>} lexer Tokenizes.
 * @property {(tokens: unknown[], visit: (token: never) => void) => void} walkTokens Visits tokens.
 * @property {(tokens: unknown[]) => string} parser Renders tokens to HTML.
 */

/**
 * The parts of highlight.js this script uses.
 * @typedef {object} Highlighter
 * @property {(name: string) => unknown} getLanguage Looks up a language.
 * @property {(code: string, options: { language: string, ignoreIllegals: boolean }) => { value: string }} highlight
 *   Highlights code.
 */

/**
 * @typedef {object} Dependencies
 * @property {new (options: { gfm: boolean }) => MarkedInstance} Marked The Marked class.
 * @property {Highlighter} hljs The highlight.js instance with the common languages.
 */

/**
 * Imports a package from this script's folder or, failing that, from the working folder.
 * @param {string} specifier Package specifier.
 * @param {string} cwd Working folder whose node_modules is the fallback.
 * @returns {Promise<Record<string, unknown> | null>} The module, or null when not installed.
 */
async function importFrom(specifier, cwd) {
  try {
    return await import(specifier);
  } catch {
    try {
      const path = createRequire(join(cwd, 'package.json')).resolve(specifier);
      return await import(pathToFileURL(path).href);
    } catch {
      return null;
    }
  }
}

/**
 * Loads marked and highlight.js.
 * @param {string} cwd Working folder.
 * @returns {Promise<{ deps: Dependencies | null, missing: string[] }>} The libraries, or the names
 *   of the missing ones.
 */
export async function loadDependencies(cwd) {
  const markedModule = await importFrom('marked', cwd);
  const hljsModule = await importFrom('highlight.js/lib/common', cwd);
  /** @type {string[]} */
  const missing = [];
  if (markedModule === null || typeof markedModule.Marked !== 'function') missing.push('marked');
  if (hljsModule === null || hljsModule.default === undefined) missing.push('highlight.js');
  if (missing.length > 0 || markedModule === null || hljsModule === null) {
    return { deps: null, missing };
  }
  return { deps: { Marked: markedModule.Marked, hljs: hljsModule.default }, missing };
}

/**
 * Reports whether a value is a non-empty string.
 * @param {unknown} value Any value.
 * @returns {value is string} True for a non-empty string.
 */
function isText(value) {
  return typeof value === 'string' && value.trim() !== '';
}

/**
 * Validates a parsed config and fills defaults. Reports every problem at once.
 * @param {unknown} raw Parsed JSON.
 * @returns {{ config: DesignConfig | null, problems: string[] }} The config, or the problems.
 */
export function validateConfig(raw) {
  /** @type {string[]} */
  const problems = [];
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { config: null, problems: ['the config must be a JSON object'] };
  }
  const data = /** @type {Record<string, unknown>} */ (raw);
  for (const key of ['title', 'lede', 'eyebrow', 'brand']) {
    if (!isText(data[key])) problems.push(`"${key}" must be a non-empty string`);
  }
  if (data.path !== undefined && !isText(data.path)) problems.push('"path" must be a string');
  const meta = data.meta ?? [];
  if (
    !Array.isArray(meta) ||
    !meta.every((chip) => chip !== null && isText(chip.label) && isText(chip.value))
  ) {
    problems.push('"meta" must be a list of { "label", "value", "tone"? }');
  }
  if (data.design !== undefined && !isText(data.design)) {
    problems.push('"design" must be a draft file name');
  }
  const research = data.research;
  if (research !== undefined) {
    const r = /** @type {Record<string, unknown>} */ (research);
    if (
      research === null ||
      typeof research !== 'object' ||
      !isText(r.overview) ||
      !Array.isArray(r.areas) ||
      !r.areas.every((area) => typeof area === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(area))
    ) {
      problems.push('"research" must be { "overview": "<file>.md", "areas": ["<kebab-name>"] }');
    } else {
      const areas = /** @type {string[]} */ (r.areas);
      for (const area of areas.filter((a) => RESERVED_IDS.includes(a))) {
        problems.push(`area "${area}" is reserved for the page; rename its file`);
      }
      for (const area of new Set(areas.filter((a, i) => areas.indexOf(a) !== i))) {
        problems.push(`area "${area}" is listed more than once`);
      }
    }
  }
  if (data.design === undefined && research === undefined) {
    problems.push('give "design", "research" or both');
  }
  const replace = data.replace ?? {};
  if (
    replace === null ||
    typeof replace !== 'object' ||
    !Object.values(replace).every(
      (list) =>
        Array.isArray(list) &&
        list.every((item) => item !== null && isText(item.from) && typeof item.to === 'string'),
    )
  ) {
    problems.push('"replace" must map a draft file name to a list of { "from", "to" }');
  }
  const text = data.text ?? {};
  if (
    text === null ||
    typeof text !== 'object' ||
    !Object.entries(text).every(([key, value]) => key in DEFAULT_TEXT && typeof value === 'string')
  ) {
    problems.push(`"text" may only set: ${Object.keys(DEFAULT_TEXT).join(', ')}`);
  }
  if (problems.length > 0) return { config: null, problems };
  return {
    config: /** @type {DesignConfig} */ ({ ...data, meta, replace, text }),
    problems,
  };
}

/**
 * Turns heading text into an id.
 * @param {string} text Heading HTML.
 * @returns {string} The id.
 */
export function slug(text) {
  return text
    .toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/&[a-z]+;|&#\d+;/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-');
}

/**
 * Escapes text for HTML.
 * @param {string} text Plain text.
 * @returns {string} Escaped text.
 */
function esc(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Renders a design and its research into the page HTML, collecting failures instead of stopping
 * at the first one.
 * @param {{ config: DesignConfig, src: string, pagePath: string, deps: Dependencies }} input
 *   Config, drafts folder, the page path shown in the rail, and the libraries.
 * @returns {{ html: string, failures: Failure[] }} The page and every failure found.
 */
export function renderPage({ config, src, pagePath, deps }) {
  const { Marked, hljs } = deps;
  const text = { ...DEFAULT_TEXT, ...config.text };
  /** @type {Failure[]} */
  const failures = [];
  const areas = config.research?.areas ?? [];

  /** Draft file name to its text before replacements, for line numbers. */
  /** @type {Map<string, string>} */
  const originals = new Map();

  /**
   * Reads one draft and applies its configured replacements.
   * @param {string} file Draft file name.
   * @returns {string} The draft text, or an empty string when unreadable.
   */
  const read = (file) => {
    const path = join(src, file);
    if (!existsSync(path)) {
      failures.push({ code: 'draft-missing', message: `${file}: not found in ${src}` });
      return '';
    }
    let md = readFileSync(path, 'utf8');
    originals.set(file, md.replace(/\r\n?/g, '\n'));
    for (const { from, to } of config.replace[file] ?? []) {
      const count = md.split(from).length - 1;
      if (count !== 1) {
        failures.push({
          code: 'replace-mismatch',
          message: `${file}: replacement text found ${count} times, expected once: "${from.slice(0, 60)}"`,
        });
      } else md = md.replace(from, () => to);
    }
    return md;
  };

  /**
   * Reads the H1 of a draft.
   * @param {string} md Draft text.
   * @param {string} file Draft file name, for the failure.
   * @returns {string} The title.
   */
  const titleOf = (md, file) => {
    const heading = new Marked({ gfm: true })
      .lexer(md)
      .find((t) => t.type === 'heading' && t.depth === 1);
    if (heading === undefined) {
      if (md !== '') failures.push({ code: 'title-missing', message: `${file}: no "# " title` });
      return file;
    }
    return heading.text ?? file;
  };

  /** Every id on the page so far, starting with the template's own and the area ids. */
  const pageIds = new Set([...RESERVED_IDS, ...areas]);

  const areaText = Object.fromEntries(areas.map((area) => [area, read(`${area}.md`)]));
  const titles = Object.fromEntries(
    areas.map((area) => [area, titleOf(areaText[area], `${area}.md`)]),
  );
  /** Draft file name to its anchor and its heading-id prefix. */
  const anchors = new Map(areas.map((area) => [`${area}.md`, { anchor: area, prefix: area }]));
  if (config.research !== undefined) {
    anchors.set(config.research.overview, { anchor: 'research', prefix: 'research' });
  }
  if (config.design !== undefined) anchors.set(config.design, { anchor: 'design', prefix: '' });

  /**
   * Renders one draft: drops its H1, shifts heading depth, prefixes ids, rewrites local links.
   * @param {string} md Draft text.
   * @param {{ prefix: string, shift: number, file: string, dropStatus: boolean }} options How.
   * @returns {string} HTML.
   */
  const render = (md, { prefix, shift, file, dropStatus }) => {
    const marked = new Marked({ gfm: true });
    const original = originals.get(file) ?? md;
    let cursor = 0;
    /**
     * Finds the line of a code fence in the draft as written, searching on from the last fence so
     * repeated fences get their own line.
     * @param {string} raw The fence's source text.
     * @returns {number} 1-based line, or 0 when a replacement changed the fence.
     */
    const lineOf = (raw) => {
      const at = original.indexOf(raw, cursor);
      if (at === -1) return 0;
      cursor = at + raw.length;
      return original.slice(0, at).split('\n').length;
    };
    /** @type {Map<string, number>} */
    const seen = new Map();
    marked.use({
      renderer: {
        /**
         * Renders a heading with a unique, prefixed id.
         * @param {{ tokens: unknown[], depth: number }} token The heading token.
         * @returns {string} HTML.
         */
        heading({ tokens, depth }) {
          const inner = this.parser.parseInline(tokens);
          let id = (prefix ? `${prefix}-` : '') + slug(inner);
          const n = seen.get(id) ?? 0;
          seen.set(id, n + 1);
          if (n) id += `-${n}`;
          if (pageIds.has(id)) {
            failures.push({
              code: 'duplicate-id',
              message: `${file}: heading "${inner.replace(/<[^>]+>/g, '')}" takes the id "${id}", which the page already uses; rename the heading`,
            });
          }
          pageIds.add(id);
          const d = Math.min(depth + shift, 6);
          return `<h${d} id="${id}">${inner}</h${d}>\n`;
        },
        /**
         * Renders a code block highlighted at build time; reports a fence with no known language.
         * @param {{ text: string, lang?: string, raw: string }} token The code token.
         * @returns {string} HTML.
         */
        code({ text: code, lang, raw }) {
          const language = (lang ?? '').trim().split(/\s+/)[0];
          const line = lineOf(raw);
          const where = line > 0 ? `${file}:${line}` : file;
          const name = HLJS_NAME[language] ?? language;
          if (!language) {
            failures.push({
              code: 'fence-language-missing',
              message: `${where}: a code fence names no language`,
            });
          } else if (language !== 'text' && !hljs.getLanguage(name)) {
            failures.push({
              code: 'fence-language-unknown',
              message: `${where}: unknown code language "${language}"`,
            });
          }
          const known = language === 'text' || (language !== '' && hljs.getLanguage(name));
          const body =
            known && language !== 'text'
              ? hljs.highlight(code, { language: name, ignoreIllegals: true }).value
              : esc(code);
          const label = LANG_LABEL[language] ?? (language || 'Text');
          return `<figure class="code"><figcaption><span>${esc(label)}</span><button type="button" class="copy" aria-label="Copy ${esc(label)} code">Copy</button></figcaption><pre><code class="hljs">${body}</code></pre></figure>\n`;
        },
      },
    });
    /**
     * Points a link to another draft at its place on the page.
     * @param {{ type: string, href: string, text: string, tokens: unknown[] }} t A token.
     * @returns {void}
     */
    const rewriteLink = (t) => {
      if (t.type !== 'link') return;
      const match = /^([^/:#?]+\.md)(#.*)?$/.exec(t.href);
      const target = match === null ? undefined : anchors.get(match[1]);
      if (match !== null && target !== undefined) {
        const fragment = match[2]?.slice(1);
        if (fragment === undefined) t.href = `#${target.anchor}`;
        else t.href = `#${target.prefix ? `${target.prefix}-` : ''}${fragment}`;
        const area = match[1].slice(0, -3);
        if (/\.md$/.test(t.text) && titles[area] !== undefined) {
          t.text = titles[area];
          t.tokens = [{ type: 'text', raw: t.text, text: t.text, escaped: false }];
        }
      } else if (t.href.startsWith('#') && prefix) {
        t.href = `#${prefix}-${t.href.slice(1)}`;
      }
    };
    const lexed = marked.lexer(md);
    const h1s = lexed.filter((t) => t.type === 'heading' && t.depth === 1);
    for (const extra of h1s.slice(1)) {
      failures.push({
        code: 'title-extra',
        message: `${file}: a second "# " heading ("${extra.raw.trim()}"); use "## " below the title`,
      });
    }
    let tokens = lexed.filter((t) => !(t.type === 'heading' && t.depth === 1));
    if (dropStatus) {
      const first = tokens.findIndex((t) => t.type !== 'space');
      if (
        first !== -1 &&
        tokens[first].type === 'paragraph' &&
        /^Status:/.test(tokens[first].raw)
      ) {
        tokens = tokens.filter((_, i) => i !== first);
      }
    }
    marked.walkTokens(tokens, rewriteLink);
    return marked
      .parser(tokens)
      .replace(/<table>/g, '<div class="table"><table>')
      .replace(/<\/table>/g, '</table></div>')
      .replace(/<a href="https?:/g, (m) => m.replace('<a ', '<a rel="noopener" '));
  };

  const hasDesign = config.design !== undefined;
  const designHtml = hasDesign
    ? render(read(config.design ?? ''), {
        prefix: '',
        shift: 0,
        file: config.design ?? '',
        dropStatus: true,
      })
    : '';
  const designToc = [...designHtml.matchAll(/<h2 id="([^"]+)">(.*?)<\/h2>/g)].map((m) => [
    m[1],
    m[2].replace(/<[^>]+>/g, ''),
  ]);
  /**
   * Renders one contents link.
   * @param {string[]} entry Id and label.
   * @returns {string} HTML.
   */
  const navLink = ([id, label]) => `<li><a href="#${id}">${label}</a></li>`;

  let researchPart = '';
  let researchNav = '';
  if (config.research !== undefined) {
    const overview = config.research.overview;
    const researchHtml = render(read(overview), {
      prefix: 'research',
      shift: 1,
      file: overview,
      dropStatus: false,
    });
    const areasHtml = areas
      .map(
        (a) =>
          `<details class="area" id="${a}">\n<summary><span>${esc(titles[a])}</span></summary>\n<div class="area-body">\n${render(areaText[a], { prefix: a, shift: 1, file: `${a}.md`, dropStatus: false })}</div>\n</details>`,
      )
      .join('\n');
    const areasBlock =
      areas.length === 0
        ? ''
        : `<h3 id="areas">${esc(text.areasHeading)}</h3>
<p class="part-note">${esc(text.areasNote)}</p>
<div class="areas">
${areasHtml}
</div>
`;
    researchPart = `<section id="research-part" aria-labelledby="research">
<h2 id="research">${esc(text.researchGroup)}</h2>
${researchHtml}
${areasBlock}</section>
`;
    researchNav = `<p class="nav-group">${esc(text.researchGroup)}</p><ol>${navLink(['research', esc(text.overviewLink)])}${areas.map((a) => navLink([a, esc(titles[a])])).join('')}</ol>`;
  }

  const nav = `
${hasDesign ? `<p class="nav-group">${esc(text.designGroup)}</p><ol>${designToc.map(navLink).join('')}</ol>` : ''}
${researchNav}`;
  const meta = config.meta
    .map(
      ({ label, value, tone }) =>
        `<li${tone ? ` class="${esc(tone)}"` : ''}><span>${esc(label)}</span> ${esc(value)}</li>`,
    )
    .join('');

  const html = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(config.title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&family=Space+Grotesk:wght@500;600&display=swap">
<style>${STYLE}</style></head>
<body><div class="layout">
<aside class="rail" aria-label="Contents">
  <details class="toc" open><summary>Contents</summary>
  <p class="brand">${esc(config.brand)}</p><p class="path">${esc(pagePath)}</p>
  <nav>${nav}</nav>
  </details>
</aside>
<main class="doc">
<header class="masthead">
  <p class="eyebrow">${esc(config.eyebrow)}</p>
  <h1>${esc(config.title)}</h1>
  <p class="lede">${esc(config.lede)}</p>
  <ul class="meta">${meta}</ul>
</header>
${hasDesign ? `<article id="design">\n${designHtml}</article>\n` : ''}
${researchPart}<footer>${esc(text.footer)}</footer>
</main>
</div>
<script>${SCRIPT}</script>
</body></html>
`;
  return { html, failures };
}

/**
 * Checks a rendered page: local links resolve, no draft link is left, no script loads from
 * elsewhere.
 * @param {string} html The page.
 * @param {string} outDir Folder the page is written to, for relative links.
 * @returns {Failure[]} Failures found.
 */
export function checkPage(html, outDir) {
  /** @type {Failure[]} */
  const failures = [];
  const allIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  const ids = new Set(allIds);
  for (const id of new Set(allIds.filter((id, i) => allIds.indexOf(id) !== i))) {
    failures.push({ code: 'duplicate-id', message: `more than one element has the id "${id}"` });
  }
  const hrefs = [...html.matchAll(/\shref="([^"]*)"/g)].map((m) => m[1]);
  /**
   * Decodes a link part, or returns null when its percent escapes are malformed.
   * @param {string} part Link text.
   * @param {(text: string) => string} decode decodeURI or decodeURIComponent.
   * @returns {string | null} The decoded text.
   */
  const tryDecode = (part, decode) => {
    try {
      return decode(part);
    } catch {
      return null;
    }
  };
  for (const href of new Set(hrefs.filter((h) => h.startsWith('#')))) {
    const id = tryDecode(href.slice(1), decodeURIComponent);
    if (id === null || !ids.has(id)) {
      failures.push({
        code: 'link-broken',
        message:
          id === null
            ? `"${href}" has a malformed percent escape`
            : `no element has the id in "${href}"`,
      });
    }
  }
  for (const href of new Set(hrefs)) {
    if (href.startsWith('#') || /^[a-z][a-z0-9+.-]*:|^\/\//i.test(href)) continue;
    const path = href.split('#')[0].split('?')[0];
    if (path.trim() === '' || path.startsWith('/') || path.startsWith('\\')) {
      failures.push({
        code: 'link-broken',
        message: `"${href}" must be a relative link to a file next to the page`,
      });
    } else if (/\.md$/i.test(path)) {
      failures.push({
        code: 'link-draft',
        message: `"${href}" points at a draft; link a draft that the config lists, or link the page`,
      });
    } else {
      const decoded = tryDecode(path, decodeURI);
      const target = decoded === null ? '' : resolve(outDir, decoded);
      const fromPage = relative(outDir, target);
      const inside = decoded !== null && fromPage !== '..' && !fromPage.startsWith(`..${sep}`);
      if (decoded === null || !inside || !existsSync(target)) {
        failures.push({
          code: 'link-broken',
          message:
            decoded === null
              ? `"${href}" has a malformed percent escape`
              : inside
                ? `"${href}" does not resolve next to the page`
                : `"${href}" leaves the page's folder`,
        });
      }
    }
  }
  if (/<script\b[^>]*\bsrc\s*=/i.test(html)) {
    failures.push({ code: 'script-external', message: 'the page loads a script from elsewhere' });
  }
  return failures;
}

/**
 * Runs the command line and returns the exit code.
 * @param {string[]} argv Arguments after the script name.
 * @param {string} [cwd] Working folder.
 * @param {typeof loadDependencies} [load] Loads the libraries; tests pass a fake.
 * @returns {Promise<number>} Exit code.
 */
export async function main(argv, cwd = process.cwd(), load = loadDependencies) {
  /** @type {{ values: Record<string, string | boolean | undefined> }} */
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        config: { type: 'string' },
        src: { type: 'string' },
        out: { type: 'string' },
        json: { type: 'boolean' },
      },
      strict: true,
    });
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.stderr.write(USAGE);
    return 2;
  }
  const { config: configArg, src: srcArg, out: outArg, json } = parsed.values;
  /**
   * Prints a result and returns its exit code.
   * @param {number} code Exit code.
   * @param {Record<string, unknown>} data Result fields.
   * @param {string[]} lines Lines for people.
   * @returns {number} The exit code.
   */
  const finish = (code, data, lines) => {
    if (json) process.stdout.write(`${JSON.stringify({ ok: code === 0, ...data }, null, 2)}\n`);
    else (code === 0 ? process.stdout : process.stderr).write(`${lines.join('\n')}\n`);
    return code;
  };
  if (typeof configArg !== 'string' || typeof outArg !== 'string') {
    if (!json) process.stderr.write(USAGE);
    return finish(
      2,
      { failures: [{ code: 'usage', message: '--config and --out are required' }] },
      ['--config and --out are required'],
    );
  }
  const configPath = resolve(cwd, configArg);
  /** @type {unknown} */
  let raw;
  try {
    raw = JSON.parse(readFileSync(configPath, 'utf8'));
  } catch (error) {
    const message = `cannot read ${configArg}: ${error instanceof Error ? error.message : String(error)}`;
    return finish(2, { failures: [{ code: 'config-unreadable', message }] }, [message]);
  }
  const { config, problems } = validateConfig(raw);
  if (config === null) {
    const failures = problems.map((message) => ({ code: 'config-invalid', message }));
    return finish(
      2,
      { failures },
      problems.map((p) => `${configArg}: ${p}`),
    );
  }
  const { deps, missing } = await load(cwd);
  if (deps === null) {
    const pins = missing.map((name) => `${name}@${TESTED_WITH[name]}`).join(' ');
    const message = `missing ${missing.join(' and ')}. Install them as pinned dev dependencies, at the latest stable versions at least 3 days old (tested with ${pins}): pnpm add -D -E ${missing.join(' ')}`;
    return finish(2, { failures: [{ code: 'dependency-missing', message }] }, [message]);
  }
  const out = resolve(cwd, outArg);
  const src = resolve(cwd, typeof srcArg === 'string' ? srcArg : dirname(configPath));
  const pagePath = config.path ?? relative(cwd, out);
  const { html, failures } = renderPage({ config, src, pagePath, deps });
  failures.push(...checkPage(html, dirname(out)));
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].length;
  const codeBlocks = (html.match(/class="hljs"/g) ?? []).length;
  if (failures.length > 0) {
    return finish(
      1,
      { out: relative(cwd, out), failures },
      failures.map((f) => `${f.code}: ${f.message}`),
    );
  }
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, html);
  const bytes = Buffer.byteLength(html, 'utf8');
  return finish(0, { out: relative(cwd, out), bytes, ids, codeBlocks, failures }, [
    `${relative(cwd, out)}: ${(bytes / 1024).toFixed(0)} KB, ${ids} ids, ${codeBlocks} code blocks`,
  ]);
}

/** Usage line. */
const USAGE =
  'usage: render.mjs --config <design.json> --out <DESIGN.html> [--src <drafts-folder>] [--json]\n';

/** Page styles: light and dark themes, a sticky contents rail, one reading column. */
export const STYLE = `
  /* Layout: a sticky contents rail beside one reading column; the rail folds into a menu on phones. */
  :root{
    --bg:#f7f8fa;--surface:#ffffff;--sunk:#eef1f5;--line:#dde2ea;--ink:#1b2130;--muted:#5b6577;
    --accent:#2f5bd3;--accent-soft:#e6ecfb;--warn:#9a5b00;--warn-soft:#fbf0dc;
    --code-bg:#f3f5f9;--syn-kw:#b0306e;--syn-str:#1d7a4f;--syn-com:#6b7484;--syn-num:#8a4dd6;--syn-fn:#2f5bd3;--syn-attr:#9a5b00;--syn-tag:#0f6f86;
    --font-display:"Space Grotesk",ui-sans-serif,system-ui,sans-serif;
    --font-body:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
    --font-mono:"JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
    --radius:10px;color-scheme:light;
  }
  @media (prefers-color-scheme:dark){:root:not([data-theme="light"]){
    --bg:#0e1117;--surface:#151a23;--sunk:#1b212c;--line:#2a3242;--ink:#e4e8f0;--muted:#97a1b3;
    --accent:#8fa9ff;--accent-soft:#1c2846;--warn:#f0b45a;--warn-soft:#2d2414;
    --code-bg:#0b0e14;--syn-kw:#ff8fbf;--syn-str:#7ed6a3;--syn-com:#7c879a;--syn-num:#c9a2ff;--syn-fn:#8fa9ff;--syn-attr:#f0b45a;--syn-tag:#6fd3e8;color-scheme:dark}}
  :root[data-theme="dark"]{
    --bg:#0e1117;--surface:#151a23;--sunk:#1b212c;--line:#2a3242;--ink:#e4e8f0;--muted:#97a1b3;
    --accent:#8fa9ff;--accent-soft:#1c2846;--warn:#f0b45a;--warn-soft:#2d2414;
    --code-bg:#0b0e14;--syn-kw:#ff8fbf;--syn-str:#7ed6a3;--syn-com:#7c879a;--syn-num:#c9a2ff;--syn-fn:#8fa9ff;--syn-attr:#f0b45a;--syn-tag:#6fd3e8;color-scheme:dark}
  *{box-sizing:border-box}
  html{scroll-padding-top:16px}
  body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.65 var(--font-body);-webkit-font-smoothing:antialiased}
  .layout{display:grid;grid-template-columns:260px minmax(0,1fr);gap:48px;max-width:1240px;margin:0 auto;
    padding-left:max(16px,env(safe-area-inset-left,0px));padding-right:max(16px,env(safe-area-inset-right,0px))}
  /* Contents rail */
  .rail{position:sticky;top:0;align-self:start;max-height:100vh;overflow-y:auto;padding-block:32px;font-size:14px}
  .rail .brand{font:600 15px var(--font-display);letter-spacing:.01em;margin:0 0 4px}
  .rail .path{font:12px var(--font-mono);color:var(--muted);margin:0 0 20px;overflow-wrap:anywhere}
  .rail summary{display:none}
  .nav-group{font-size:11.5px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);margin:18px 0 6px}
  .rail ol{list-style:none;margin:0;padding:0;display:grid;gap:1px}
  .rail li{margin:0}
  .rail a{display:block;padding:4px 10px;border-radius:6px;color:var(--muted);text-decoration:none;line-height:1.45}
  .rail a:hover{color:var(--ink);background:var(--sunk)}
  .rail a.active{color:var(--accent);background:var(--accent-soft);font-weight:500}
  /* Reading column */
  .doc{min-width:0;padding-block:40px 96px;max-width:860px}
  .masthead{padding-bottom:28px;border-bottom:1px solid var(--line);margin-bottom:8px}
  .eyebrow{font:12.5px var(--font-mono);color:var(--muted);margin:0 0 10px}
  h1{font:600 clamp(30px,4.2vw,42px)/1.1 var(--font-display);letter-spacing:-.015em;margin:0 0 12px;text-wrap:balance}
  .lede{font-size:18px;color:var(--muted);max-width:62ch;margin:0 0 22px}
  .meta{display:flex;flex-wrap:wrap;gap:8px;margin:0;padding:0;list-style:none}
  .meta li{display:flex;gap:6px;align-items:baseline;background:var(--surface);border:1px solid var(--line);border-radius:999px;padding:4px 12px;font-size:13px;margin:0}
  .meta li span{color:var(--muted)} .meta li.warn{background:var(--warn-soft);border-color:transparent;color:var(--warn)} .meta li.warn span{color:inherit}
  h2{font:600 26px/1.25 var(--font-display);letter-spacing:-.01em;margin:56px 0 14px;text-wrap:balance}
  h3{font:600 19px/1.35 var(--font-display);margin:34px 0 10px;text-wrap:balance}
  h4,h5,h6{font-weight:600;font-size:16px;margin:24px 0 8px}
  h2[id],h3[id],h4[id]{scroll-margin-top:16px}
  p,li{max-width:72ch} p{margin:10px 0} ul,ol{padding-left:22px} li{margin:4px 0}
  a{color:var(--accent);text-underline-offset:2px;text-decoration-thickness:1px;overflow-wrap:break-word}
  a:focus-visible,button:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:4px}
  strong{font-weight:600}
  :not(pre)>code{font:.86em var(--font-mono);background:var(--sunk);border:1px solid var(--line);border-radius:5px;padding:.05em .35em;overflow-wrap:break-word}
  blockquote{margin:16px 0;padding:10px 16px;background:var(--accent-soft);border-radius:var(--radius);color:var(--ink)}
  hr{border:0;border-top:1px solid var(--line);margin:32px 0}
  /* Tables */
  .table{overflow-x:auto;margin:16px 0;border:1px solid var(--line);border-radius:var(--radius);background:var(--surface)}
  table{border-collapse:collapse;width:100%;font-size:14px;line-height:1.5}
  th,td{padding:9px 12px;text-align:left;vertical-align:top;border-bottom:1px solid var(--line)}
  tr:last-child td{border-bottom:0}
  th{background:var(--sunk);font-size:12px;font-weight:600;letter-spacing:.05em;text-transform:uppercase;color:var(--muted);white-space:nowrap}
  td:first-child{font-weight:500}
  td:first-child code{white-space:nowrap}
  td li,td p{max-width:none}
  /* Code */
  figure.code{margin:18px 0;border:1px solid var(--line);border-radius:var(--radius);background:var(--code-bg);overflow:hidden}
  figure.code figcaption{display:flex;justify-content:space-between;align-items:center;padding:6px 8px 6px 14px;border-bottom:1px solid var(--line);font:12px var(--font-mono);color:var(--muted)}
  .copy{font:12px var(--font-body);color:var(--muted);background:transparent;border:1px solid var(--line);border-radius:6px;padding:3px 10px;cursor:pointer}
  .copy:hover{color:var(--ink);background:var(--sunk)}
  pre{margin:0;padding:14px 16px;overflow-x:auto;font:13.5px/1.6 var(--font-mono);tab-size:2}
  pre code{font:inherit}
  .hljs-keyword,.hljs-selector-tag,.hljs-literal,.hljs-section,.hljs-doctag{color:var(--syn-kw)}
  .hljs-string,.hljs-regexp,.hljs-addition{color:var(--syn-str)}
  .hljs-comment,.hljs-quote,.hljs-deletion{color:var(--syn-com);font-style:italic}
  .hljs-number,.hljs-symbol,.hljs-bullet{color:var(--syn-num)}
  .hljs-title,.hljs-built_in{color:var(--syn-fn)}
  .hljs-attr,.hljs-attribute,.hljs-variable,.hljs-template-variable,.hljs-property,.hljs-params,.hljs-type{color:var(--syn-attr)}
  .hljs-tag,.hljs-name,.hljs-selector-class,.hljs-selector-id,.hljs-link,.hljs-meta{color:var(--syn-tag)}
  .hljs-strong{font-weight:600} .hljs-emphasis{font-style:italic}
  /* Research areas */
  .areas{display:grid;gap:10px;margin-top:16px}
  details.area{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);min-width:0}
  details.area>summary{cursor:pointer;list-style:none;display:flex;justify-content:space-between;align-items:center;gap:12px;padding:14px 18px;font:600 17px var(--font-display)}
  details.area>summary::-webkit-details-marker{display:none}
  details.area>summary::after{content:"";width:8px;height:8px;border-right:2px solid var(--muted);border-bottom:2px solid var(--muted);transform:rotate(45deg);transition:transform .15s;flex:none}
  details.area[open]>summary::after{transform:rotate(-135deg)}
  details.area[open]>summary{border-bottom:1px solid var(--line)}
  .area-body{padding:4px 18px 18px;min-width:0}
  .area-body>h3:first-child{margin-top:18px}
  .part-note{color:var(--muted);font-size:14px}
  footer{margin-top:64px;padding-top:16px;border-top:1px solid var(--line);color:var(--muted);font-size:13px}
  @media (prefers-reduced-motion:reduce){*{transition:none!important;scroll-behavior:auto!important}}
  /* Phones and narrow windows: the rail becomes a contents menu above the page. */
  @media (max-width:960px){
    .layout{grid-template-columns:minmax(0,1fr);gap:0}
    .rail{position:static;max-height:none;padding-block:16px 0}
    .rail summary{display:block;cursor:pointer;font-weight:600;padding:10px 14px;background:var(--surface);border:1px solid var(--line);border-radius:var(--radius)}
    .doc{padding-top:20px}
  }
`;

/** Inline page script: opens linked areas, folds the rail on phones, marks the current section, copies code. */
export const SCRIPT = `
  // Open the collapsed area that holds a linked heading, then scroll to it.
  function openTarget() {
    const id = location.hash && decodeURIComponent(location.hash.slice(1));
    const el = id && document.getElementById(id);
    if (!el) return;
    for (let d = el.closest("details.area"); d; d = d.parentElement.closest("details.area")) d.open = true;
    el.scrollIntoView();
  }
  addEventListener("hashchange", openTarget);
  openTarget();
  // On phones the contents start folded, and fold again after a pick.
  const narrow = matchMedia("(max-width: 960px)");
  const toc = document.querySelector(".toc");
  if (narrow.matches) toc.open = false;
  document.querySelectorAll(".rail a").forEach((a) => a.addEventListener("click", () => { if (narrow.matches) toc.open = false; }));
  narrow.addEventListener("change", (e) => { toc.open = !e.matches; });
  // Mark the section being read in the contents rail.
  const links = new Map([...document.querySelectorAll(".rail a")].map((a) => [a.getAttribute("href").slice(1), a]));
  const watcher = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) {
      links.forEach((a) => a.classList.remove("active"));
      links.get(e.target.id)?.classList.add("active");
    }
  }, { rootMargin: "0px 0px -75% 0px" });
  links.forEach((_, id) => { const t = document.getElementById(id); if (t) watcher.observe(t); });
  // Copy buttons on code blocks.
  document.querySelectorAll(".copy").forEach((b) => b.addEventListener("click", async () => {
    const code = b.closest("figure").querySelector("code");
    try { await navigator.clipboard.writeText(code.innerText); b.textContent = "Copied"; }
    catch { getSelection().selectAllChildren(code); b.textContent = "Selected"; }
    setTimeout(() => { b.textContent = "Copy"; }, 1500);
  }));
`;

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
  process.exitCode = await main(process.argv.slice(2));
}
