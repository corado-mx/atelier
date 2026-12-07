// Merges the kit's entries into files the repository shares with its users: hook settings, MCP
// lists and `.gitignore`. Each entry the kit inserts is recorded with a hash, so a later run removes
// exactly those. An entry the repository already had is recorded as pre-existing and never removed.
// A file keeps its indentation, line endings and final new line.

import type { Notice } from '../cli/notice.ts';
import { isObject } from '../json.ts';
import {
  ANTIGRAVITY_GROUP,
  isGuardAntigravityGroup,
  isKitHookGroup,
  sha256,
  SHARED_FILES,
  type LockedEntry,
} from '../lock.ts';

/** A JSON value. */
export type Json =
  null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };

/** One entry the kit adds to a shared file. */
export type Entry =
  | {
      /** A key in an object, such as `mcpServers.atelier-linear`. The kit owns the key's name. */
      readonly kind: 'json-key';
      /** The file, relative to the repository root. */
      readonly file: string;
      /** Keys of the object that holds the entry. */
      readonly at: readonly string[];
      /** The entry's key. */
      readonly key: string;
      /** The entry's value. */
      readonly value: Json;
    }
  | {
      /** An item in an array, such as one hook group under `hooks.PreToolUse`. */
      readonly kind: 'json-item';
      /** The file, relative to the repository root. */
      readonly file: string;
      /** Keys of the array that holds the entry. */
      readonly at: readonly string[];
      /** The item: a hook group that runs the guard. */
      readonly value: Json;
    }
  | {
      /** A line in a text file, such as one `.gitignore` pattern. */
      readonly kind: 'line';
      /** The file, relative to the repository root. */
      readonly file: string;
      /** The line. */
      readonly value: string;
    };

/**
 * Writes a value as JSON with sorted keys, so equal values hash the same.
 * @param value A value parsed from JSON or built as JSON.
 * @returns Canonical JSON.
 */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (isObject(value)) {
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * Hashes a JSON value.
 * @param value The value.
 * @returns The hash the lock records.
 */
function hashOf(value: unknown): string {
  return sha256(canonical(value));
}

/**
 * Builds the lock record of an entry.
 * @param entry The entry.
 * @returns The record.
 */
export function lockedOf(entry: Entry): LockedEntry {
  if (entry.kind === 'line') {
    return { kind: entry.kind, file: entry.file, at: [], hash: sha256(entry.value) };
  }
  const base = { kind: entry.kind, file: entry.file, at: entry.at, hash: hashOf(entry.value) };
  return entry.kind === 'json-key' ? { ...base, key: entry.key } : base;
}

/** What merging one file gives. */
export interface Merged {
  /** The new text, or undefined to remove the file. */
  readonly text: string | undefined;
  /** True when the text differs from what was there. */
  readonly changed: boolean;
  /** Entries now in the file that the kit checks; pre-existing ones are marked. */
  readonly recorded: readonly LockedEntry[];
  /** Kit entries someone changed, which this merge put back. */
  readonly restored: readonly Notice[];
}

/** How a text file is laid out, so a rewrite keeps it. */
interface Layout {
  /** JSON indentation: a tab or a number of spaces. */
  readonly indent: string | number;
  /** The line ending. */
  readonly eol: '\n' | '\r\n';
  /** True when the file ends with a line ending. */
  readonly finalNewline: boolean;
}

/**
 * Reads a file's layout; a new file gets two spaces, `\n` and a final new line.
 * @param text The file, or undefined.
 * @returns The layout.
 */
function layoutOf(text: string | undefined): Layout {
  if (text === undefined || text === '') return { indent: 2, eol: '\n', finalNewline: true };
  const indent = /^([ \t]+)\S/m.exec(text)?.[1] ?? '  ';
  return {
    indent: indent.startsWith('\t') ? '\t' : indent.length,
    eol: text.includes('\r\n') ? '\r\n' : '\n',
    finalNewline: text.endsWith('\n'),
  };
}

/** A mutable JSON object, used only while merging. */
type Draft = Record<string, unknown>;

/** The container at a path, and how many of its last keys the walk created. */
interface Reached {
  /** The object or array. */
  readonly holder: Draft | unknown[];
  /** Keys at the end of the path that did not exist before the walk. */
  readonly made: number;
}

/**
 * Walks to the object or array at a path.
 * @param doc The document.
 * @param at Keys from the top.
 * @param create True to create missing objects and the final container.
 * @param leaf What to create at the end: an object or an array.
 * @returns The container, undefined when missing, or a message when a step is the wrong type.
 */
function walkTo(
  doc: Draft,
  at: readonly string[],
  create: boolean,
  leaf: 'object' | 'array',
): Reached | undefined | string {
  let here: unknown = doc;
  let made = 0;
  for (const [i, key] of at.entries()) {
    if (!isObject(here)) return `"${at.slice(0, i).join('.')}" is not an object`;
    const node: Draft = here;
    if (!(key in node)) {
      if (!create) return undefined;
      node[key] = i === at.length - 1 && leaf === 'array' ? [] : {};
      made += 1;
    }
    here = node[key];
  }
  if (leaf === 'array') {
    return Array.isArray(here) ? { holder: here, made } : `"${at.join('.')}" is not an array`;
  }
  return isObject(here) ? { holder: here, made } : `"${at.join('.')}" is not an object`;
}

/**
 * Removes the containers the kit created that are now empty, deepest first. A container the
 * user had, even an empty one, stays.
 * @param doc The document.
 * @param removed Entries just removed.
 */
function pruneOwned(doc: Draft, removed: readonly LockedEntry[]): void {
  const paths = new Map<string, readonly string[]>();
  for (const entry of removed) {
    for (let j = 0; j < (entry.owns ?? 0); j += 1) {
      const path = entry.at.slice(0, entry.at.length - j);
      paths.set(JSON.stringify(path), path);
    }
  }
  const deepestFirst = [...paths.values()].sort((a, b) => b.length - a.length);
  for (const path of deepestFirst) {
    const parent = walkTo(doc, path.slice(0, -1), false, 'object');
    const key = path.at(-1) ?? '';
    if (parent === undefined || typeof parent === 'string' || Array.isArray(parent.holder)) {
      continue;
    }
    const node: unknown = parent.holder[key];
    const empty = Array.isArray(node)
      ? node.length === 0
      : isObject(node) && Object.keys(node).length === 0;
    if (empty) Reflect.deleteProperty(parent.holder, key);
  }
}

/**
 * Tells whether two records name the same place: file, holder path and key.
 * @param a A record.
 * @param b Another record.
 * @returns True for the same place.
 */
function samePlace(a: LockedEntry, b: LockedEntry): boolean {
  return a.file === b.file && a.key === b.key && a.at.join('\0') === b.at.join('\0');
}

/**
 * Builds a record, carrying over the containers the old lock said the kit created there.
 * @param base The new record.
 * @param made Containers this run created, or 0.
 * @param old Old records in the file.
 * @param preexisting True when the repository already had the entry before the kit.
 * @returns The record.
 */
function record(
  base: LockedEntry,
  made: number,
  old: readonly LockedEntry[],
  preexisting: boolean,
): LockedEntry {
  const carried = Math.max(0, ...old.filter((o) => samePlace(o, base)).map((o) => o.owns ?? 0));
  const owns = Math.max(made, carried);
  return {
    ...base,
    ...(owns > 0 && !preexisting ? { owns } : {}),
    ...(preexisting ? { preexisting: true as const } : {}),
  };
}

/**
 * Tells whether the old lock owned an entry with this hash at this place.
 * @param old Old records in the file.
 * @param base The new record.
 * @returns True when the kit inserted it before.
 */
function ownedBefore(old: readonly LockedEntry[], base: LockedEntry): boolean {
  return old.some((o) => samePlace(o, base) && o.hash === base.hash && o.preexisting !== true);
}

/**
 * Merges a JSON file. Keeps an entry that is already right, puts back a kit entry someone
 * changed, adds a missing one, then removes the old lock's own entries this run no longer writes.
 * @param file The file, for messages.
 * @param text The current text, or undefined when there is no file.
 * @param old Entries the old lock recorded in this file.
 * @param add Entries to write to this file.
 * @param created True when the kit created this file, so it goes away once empty.
 * @returns The merge, or a message when the file's shape blocks it.
 */
function mergeJson(
  file: string,
  text: string | undefined,
  old: readonly LockedEntry[],
  add: readonly Entry[],
  created: boolean,
): Merged | string {
  let parsed: unknown = {};
  if (text !== undefined) {
    try {
      parsed = JSON.parse(text);
    } catch {
      return 'it is not valid JSON';
    }
  }
  if (!isObject(parsed)) return 'it is not a JSON object';
  const draft: Draft = structuredClone(parsed);
  const recorded: LockedEntry[] = [];
  const restored: Notice[] = [];
  const claimed = new Set<unknown>();
  for (const entry of add) {
    if (entry.kind === 'line') continue;
    const base = lockedOf(entry);
    const reached = walkTo(draft, entry.at, true, entry.kind === 'json-key' ? 'object' : 'array');
    if (typeof reached === 'string' || reached === undefined) {
      return reached ?? 'cannot reach the entry';
    }
    const holder = reached.holder;
    if (entry.kind === 'json-item') {
      if (!Array.isArray(holder)) return `"${entry.at.join('.')}" is not an array`;
      const same = holder.findIndex((item) => !claimed.has(item) && hashOf(item) === base.hash);
      if (same !== -1) {
        claimed.add(holder[same]);
        // A guard group is always the kit's: one left behind would run a guard uninstall removed.
        const preexisting = !ownedBefore(old, base) && !isKitHookGroup(file, holder[same]);
        recorded.push(record(base, 0, old, preexisting));
        continue;
      }
      const edited = holder.findIndex((item) => !claimed.has(item) && isKitHookGroup(file, item));
      const value: unknown = structuredClone(entry.value);
      claimed.add(value);
      if (edited === -1) holder.push(value);
      else {
        const before = hashOf(holder[edited]);
        holder[edited] = value;
        // An item an older kit version wrote is an upgrade; anything else was edited by hand.
        if (old.some((o) => samePlace(o, base) && o.hash === before)) {
          recorded.push(record(base, reached.made, old, false));
          continue;
        }
        restored.push({
          code: 'kit-entry-restored',
          message: `${file}: put back the kit's hook group in "${entry.at.join('.')}", which someone changed`,
        });
      }
      recorded.push(record(base, reached.made, old, false));
      continue;
    }
    if (Array.isArray(holder)) return `"${entry.at.join('.')}" is not an object`;
    const where = [...entry.at, entry.key].join('.');
    if (entry.key in holder && hashOf(holder[entry.key]) === base.hash) {
      recorded.push(record(base, 0, old, !ownedBefore(old, base)));
      continue;
    }
    const before = entry.key in holder ? hashOf(holder[entry.key]) : undefined;
    // A value an older kit version wrote is an upgrade; anything else was changed by hand.
    const upgrade = old.some((o) => samePlace(o, base) && o.hash === before);
    if (before !== undefined && !upgrade) {
      restored.push({
        code: 'kit-entry-restored',
        message: `${file}: put back the kit's value of "${where}", which was ${canonical(holder[entry.key])}`,
      });
    }
    holder[entry.key] = structuredClone(entry.value);
    recorded.push(record(base, reached.made, old, false));
  }
  const stale = old.filter(
    (o) => o.preexisting !== true && !recorded.some((r) => samePlace(r, o) && r.hash === o.hash),
  );
  for (const entry of stale) {
    const reached = walkTo(draft, entry.at, false, entry.kind === 'json-key' ? 'object' : 'array');
    if (reached === undefined || typeof reached === 'string') continue;
    const holder = reached.holder;
    if (Array.isArray(holder)) {
      // Only a group that runs the guard can be the kit's, whatever the lock says.
      const index = holder.findIndex(
        (item) => !claimed.has(item) && hashOf(item) === entry.hash && isKitHookGroup(file, item),
      );
      if (index !== -1) holder.splice(index, 1);
    } else if (
      entry.key !== undefined &&
      entry.key in holder &&
      hashOf(holder[entry.key]) === entry.hash
    ) {
      Reflect.deleteProperty(holder, entry.key);
    }
  }
  pruneOwned(draft, stale);
  if (text !== undefined && canonical(parsed) === canonical(draft)) {
    return { text, changed: false, recorded, restored };
  }
  if (created && Object.keys(draft).length === 0) {
    return { text: undefined, changed: text !== undefined, recorded, restored };
  }
  const layout = layoutOf(text);
  const body = JSON.stringify(draft, null, layout.indent).replaceAll('\n', layout.eol);
  return {
    text: body + (layout.finalNewline ? layout.eol : ''),
    changed: true,
    recorded,
    restored,
  };
}

/**
 * Merges a text file of lines, comparing lines without their `\r`.
 * @param text The current text, or undefined when there is no file.
 * @param old Entries the old lock recorded in this file.
 * @param add Entries to write to this file.
 * @param created True when the kit created this file, so it goes away once empty.
 * @returns The merge.
 */
function mergeLines(
  text: string | undefined,
  old: readonly LockedEntry[],
  add: readonly Entry[],
  created: boolean,
): Merged {
  const layout = layoutOf(text);
  const lines = text === undefined || text === '' ? [] : text.split(/\r?\n/);
  if (layout.finalNewline && lines.at(-1) === '') lines.pop();
  const recorded: LockedEntry[] = [];
  const claimed = new Set<number>();
  for (const entry of add) {
    if (entry.kind !== 'line') continue;
    const base = lockedOf(entry);
    const index = lines.findIndex((line, i) => !claimed.has(i) && line === entry.value);
    if (index !== -1) {
      claimed.add(index);
      recorded.push(record(base, 0, old, !ownedBefore(old, base)));
      continue;
    }
    lines.push(entry.value);
    claimed.add(lines.length - 1);
    recorded.push(record(base, 0, old, false));
  }
  const stale = old.filter(
    (o) => o.preexisting !== true && !recorded.some((r) => r.hash === o.hash),
  );
  const removeAt = new Set<number>();
  for (const entry of stale) {
    const index = lines.findIndex(
      (line, i) => !claimed.has(i) && !removeAt.has(i) && sha256(line) === entry.hash,
    );
    if (index !== -1) removeAt.add(index);
  }
  const kept = lines.filter((_, i) => !removeAt.has(i));
  const next =
    kept.length === 0 ? '' : kept.join(layout.eol) + (layout.finalNewline ? layout.eol : '');
  if (text !== undefined && next === text) return { text, changed: false, recorded, restored: [] };
  if (created && kept.length === 0) {
    return { text: undefined, changed: text !== undefined, recorded, restored: [] };
  }
  return { text: next, changed: true, recorded, restored: [] };
}

/**
 * Finds lock entries that claim a hook group the kit did not write: an item with the entry's hash
 * that does not run the guard. The lock cannot be trusted to name only the kit's groups.
 * @param text The shared file's text, or undefined.
 * @param entries The lock's entries in this file.
 * @returns A message per such entry.
 */
export function foreignClaims(text: string | undefined, entries: readonly LockedEntry[]): string[] {
  if (text === undefined) return [];
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return [];
  }
  if (!isObject(doc)) return [];
  const draft: Draft = structuredClone(doc);
  return entries.flatMap((entry) => {
    if (entry.kind !== 'json-item' || entry.preexisting === true) return [];
    const reached = walkTo(draft, entry.at, false, 'array');
    if (reached === undefined || typeof reached === 'string' || !Array.isArray(reached.holder)) {
      return [];
    }
    const foreign = reached.holder.some(
      (item) => hashOf(item) === entry.hash && !isKitHookGroup(entry.file, item),
    );
    return foreign
      ? [
          `${entry.file}: the lock claims a hook group in "${entry.at.join('.')}" that does not run the guard`,
        ]
      : [];
  });
}

/**
 * Takes out every hook registration in the kit's exact shape, whatever the lock says: a Claude Code
 * or Codex hook group that runs the guard, or the kit's Antigravity group. Uninstall runs it after removing
 * the lock's entries, so a lock that lost its entries cannot leave a hook running a guard that is
 * gone (Claude Code and Codex would then block every tool call). Containers the sweep empties go too.
 * @param file The file, relative to the repository root.
 * @param text The current text, or undefined when there is no file.
 * @param created True when the kit created this file, so it goes away once empty.
 * @returns The new text (undefined to remove the file) and whether it changed.
 */
export function sweepGuards(
  file: string,
  text: string | undefined,
  created: boolean,
): { text: string | undefined; changed: boolean } {
  if (text === undefined) return { text, changed: false };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { text, changed: false };
  }
  if (!isObject(parsed)) return { text, changed: false };
  const draft: Draft = structuredClone(parsed);
  let changed = false;
  if (file.endsWith(SHARED_FILES.claudeSettings) || file === SHARED_FILES.codexHooks) {
    const hooks = draft['hooks'];
    if (isObject(hooks)) {
      const events: Draft = { ...hooks };
      for (const [event, groups] of Object.entries(events)) {
        if (!Array.isArray(groups)) continue;
        const kept = groups.filter((group: unknown) => !isKitHookGroup(file, group));
        if (kept.length === groups.length) continue;
        changed = true;
        if (kept.length === 0) Reflect.deleteProperty(events, event);
        else events[event] = kept;
      }
      if (changed) {
        if (Object.keys(events).length === 0) Reflect.deleteProperty(draft, 'hooks');
        else draft['hooks'] = events;
      }
    }
  }
  if (file === SHARED_FILES.antigravityHooks && isGuardAntigravityGroup(draft[ANTIGRAVITY_GROUP])) {
    Reflect.deleteProperty(draft, ANTIGRAVITY_GROUP);
    changed = true;
  }
  if (!changed) return { text, changed: false };
  if (created && Object.keys(draft).length === 0) return { text: undefined, changed: true };
  const layout = layoutOf(text);
  const body = JSON.stringify(draft, null, layout.indent).replaceAll('\n', layout.eol);
  return { text: body + (layout.finalNewline ? layout.eol : ''), changed: true };
}

/**
 * Merges one shared file.
 * @param file The file, relative to the repository root.
 * @param text The current text, or undefined when there is no file.
 * @param old Entries the old lock recorded in this file.
 * @param add Entries to write to this file; empty to take the kit's own entries out.
 * @param created True when the kit created this file, so it goes away once empty.
 * @returns The merge, or a message when the file's shape blocks it.
 */
export function mergeFile(
  file: string,
  text: string | undefined,
  old: readonly LockedEntry[],
  add: readonly Entry[],
  created: boolean,
): Merged | string {
  if (file.endsWith('.json')) return mergeJson(file, text, old, add, created);
  return mergeLines(text, old, add, created);
}

/**
 * Looks for a recorded entry in a file.
 * @param text The file's text, or undefined when there is no file.
 * @param entry The entry.
 * @returns `present` when the entry is there unchanged, `other` when its key holds another value,
 *   `missing` otherwise.
 */
export function findEntry(
  text: string | undefined,
  entry: LockedEntry,
): 'present' | 'other' | 'missing' {
  if (text === undefined) return 'missing';
  if (entry.kind === 'line') {
    return text.split(/\r?\n/).some((line) => sha256(line) === entry.hash) ? 'present' : 'missing';
  }
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return 'missing';
  }
  if (!isObject(doc)) return 'missing';
  const reached = walkTo(
    structuredClone(doc),
    entry.at,
    false,
    entry.kind === 'json-key' ? 'object' : 'array',
  );
  if (reached === undefined || typeof reached === 'string') return 'missing';
  const holder = reached.holder;
  if (Array.isArray(holder)) {
    return holder.some((item) => sha256(canonical(item)) === entry.hash) ? 'present' : 'missing';
  }
  if (entry.key === undefined || !(entry.key in holder)) return 'missing';
  return sha256(canonical(holder[entry.key])) === entry.hash ? 'present' : 'other';
}
