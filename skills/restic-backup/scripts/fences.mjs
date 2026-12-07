// Finds fenced code blocks and inline code in Markdown. Shared by the infra checkers: each skill
// keeps an identical copy, because hosts install skill folders separately; a test keeps the copies
// the same.
// Handles fences of three or more backticks or tildes, fences inside `>` quotes and list items,
// and an unclosed fence, which runs to the end of the file.

/**
 * @typedef {object} CodeBlock
 * @property {string} info The info string after the opening fence, such as `sh` or `ini`.
 * @property {string} body The block's lines, with the quote markers and indentation removed.
 * @property {number} line The 1-based line number of the opening fence.
 * @property {number} end The 1-based line number of the block's last line, closing fence included.
 */

const OPEN = /^((?:[ \t]*>)*)([ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?[ \t]*)(`{3,}|~{3,})(.*)$/;

/**
 * Removes up to `depth` quote markers and up to `indent` columns of leading spaces from a line.
 * @param {string} line A line inside a block.
 * @param {number} depth How many `>` markers the opening fence sat under.
 * @param {number} indent How many columns the opening fence was indented, after the markers.
 * @returns {string | null} The stripped line, or null when the quote ended.
 */
function strip(line, depth, indent) {
  let rest = line;
  for (let i = 0; i < depth; i += 1) {
    const m = /^[ \t]*>[ \t]?/.exec(rest);
    if (m === null) return null;
    rest = rest.slice(m[0].length);
  }
  let removed = 0;
  while (removed < indent && (rest.startsWith(' ') || rest.startsWith('\t'))) {
    rest = rest.slice(1);
    removed += 1;
  }
  return rest;
}

/**
 * Finds every fenced code block.
 * @param {string} text Markdown.
 * @returns {CodeBlock[]} The blocks, in order.
 */
export function codeBlocks(text) {
  const lines = text.split(/\r?\n/);
  /** @type {CodeBlock[]} */
  const blocks = [];
  for (let i = 0; i < lines.length; i += 1) {
    const open = OPEN.exec(lines[i]);
    if (open === null) continue;
    const fence = open[3];
    if (fence[0] === '`' && open[4].includes('`')) continue;
    const depth = (open[1].match(/>/g) ?? []).length;
    const indent = open[2].replace(/\t/g, '    ').length;
    /** @type {string[]} */
    const body = [];
    let j = i + 1;
    let quoteEnded = false;
    for (; j < lines.length; j += 1) {
      const inner = strip(lines[j], depth, indent);
      if (inner === null) {
        quoteEnded = true;
        break;
      }
      const close = /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/.exec(inner);
      if (close !== null && close[1][0] === fence[0] && close[1].length >= fence.length) break;
      body.push(inner);
    }
    if (j >= lines.length)
      while (body.length > 0 && body[body.length - 1].trim() === '') body.pop();
    const end = quoteEnded || j >= lines.length ? j : j + 1;
    blocks.push({ info: open[4].trim(), body: body.join('\n'), line: i + 1, end });
    // A closing fence is used up; a line that ended the quote is not, and may open a block.
    i = quoteEnded ? j - 1 : j;
  }
  return blocks;
}

/**
 * Finds inline code spans outside fenced blocks, honouring spans opened by several backticks.
 * @param {string} text Markdown.
 * @returns {string[]} The code in each span, trimmed of one space on each side.
 */
export function inlineCode(text) {
  const lines = text.split(/\r?\n/);
  const inBlock = new Set();
  for (const block of codeBlocks(text)) {
    for (let k = block.line - 1; k < block.end; k += 1) inBlock.add(k);
  }
  const prose = lines.filter((_, k) => !inBlock.has(k)).join('\n');
  return [...prose.matchAll(/(`+)(?!`)([\s\S]*?[^`])\1(?!`)/g)].map((m) =>
    m[2].replace(/^ (.*) $/s, '$1'),
  );
}
