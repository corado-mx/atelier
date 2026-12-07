// Licence carry-over. Some skills adapt MIT or Apache-2.0 files, and those licences require the
// notice to travel with the files. An install keeps the NOTICE.md rows for every file it copies,
// and the licence texts those rows name.

/** One row of the NOTICE.md table. */
interface NoticeRow {
  /** The row's Markdown line, unchanged. */
  readonly line: string;
  /** Paths the row's first column names, such as `skills/dependencies/SKILL.md`. */
  readonly paths: readonly string[];
  /** The licence column. */
  readonly license: string;
}

/** NOTICE.md, split into the part before the table, the table head and its rows. */
interface NoticeTable {
  /** Lines before the table. */
  readonly intro: readonly string[];
  /** The header and separator lines. */
  readonly head: readonly string[];
  /** The rows. */
  readonly rows: readonly NoticeRow[];
}

/**
 * Splits a table line into cells.
 * @param line A Markdown table line.
 * @returns The cells, trimmed.
 */
function cells(line: string): string[] {
  return line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((cell) => cell.trim());
}

/**
 * Parses NOTICE.md.
 * @param text The file.
 * @returns The table.
 */
function parseNotice(text: string): NoticeTable {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line.startsWith('|'));
  if (start === -1) return { intro: lines, head: [], rows: [] };
  const intro = lines.slice(0, start);
  const head = lines.slice(start, start + 2);
  const rows: NoticeRow[] = [];
  for (const line of lines.slice(start + 2)) {
    if (!line.startsWith('|')) break;
    const row = cells(line);
    const paths = [...(row[0] ?? '').matchAll(/`([^`]+)`/g)].map((match) => match[1] ?? '');
    rows.push({ line, paths, license: row.at(-1) ?? '' });
  }
  return { intro, head, rows };
}

/**
 * Tells whether a NOTICE path, which may end in a `*` glob, names a file the install copies.
 * @param notice The path from the row.
 * @param installed Paths the install copies, relative to the kit root.
 * @returns True on a match.
 */
function names(notice: string, installed: readonly string[]): boolean {
  if (!notice.includes('*')) return installed.includes(notice);
  const pattern = new RegExp(
    `^${notice
      .split('*')
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('[^/]*')}$`,
  );
  return installed.some((path) => pattern.test(path));
}

/** What an install must carry for its licences. */
export interface Carried {
  /** NOTICE.md holding only the rows for the copied files; undefined when no row applies. */
  readonly notice: string | undefined;
  /** Licence ids whose text must ship, such as `Apache-2.0`. */
  readonly licenses: readonly string[];
}

/** Which kit files an install copies. */
export interface Copied {
  /** Paths the install copies, relative to the kit root. */
  readonly files: readonly string[];
  /** Folders whose every file the install carries, such as `packages/guard/`, bundled into one. */
  readonly bundled: readonly string[];
}

/**
 * Picks the NOTICE.md rows and licence texts for the files an install copies.
 * @param text The kit's NOTICE.md.
 * @param copied What the install copies.
 * @param known Licence ids the kit has a text for, such as `Apache-2.0`.
 * @returns The NOTICE.md to ship and the licences it names.
 */
export function carryNotices(text: string, copied: Copied, known: readonly string[]): Carried {
  const table = parseNotice(text);
  /** Tells whether the install carries a path a row names. */
  const carries = (path: string): boolean =>
    names(path, copied.files) || copied.bundled.some((folder) => path.startsWith(folder));
  const rows = table.rows.filter((row) => row.paths.some(carries));
  if (rows.length === 0) return { notice: undefined, licenses: [] };
  const licenses = known.filter((id) => rows.some((row) => row.license.includes(id)));
  const notice = [...table.intro, ...table.head, ...rows.map((row) => row.line), ''].join('\n');
  return { notice, licenses };
}
