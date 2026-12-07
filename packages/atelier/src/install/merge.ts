// Merges the kit's entries into files the repository shares with its users: hook settings, MCP
// lists and `.gitignore`. Only the entries the kit adds are touched, and each is recorded with a
// hash, so a later run removes exactly those and leaves everything else as it was.

import type { Notice } from '../cli/notice.ts';
import { isObject } from '../json.ts';
import { sha256, type LockedEntry } from '../lock.ts';

/** A JSON value. */
export type Json =
  null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };

/** One entry the kit adds to a shared file. */
export type Entry =
  | {
      /** A key in an object, such as `mcpServers.linear`. */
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
      /** The item. */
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
 * Hashes an entry's value.
 * @param entry The entry.
 * @returns The hash the lock records.
 */
function entryHash(entry: Entry): string {
  return sha256(entry.kind === 'line' ? entry.value : canonical(entry.value));
}

/**
 * Builds the lock record of an entry.
 * @param entry The entry.
 * @returns The record.
 */
function lockedOf(entry: Entry): LockedEntry {
  const base = { kind: entry.kind, file: entry.file, hash: entryHash(entry) };
  if (entry.kind === 'line') return { ...base, at: [] };
  if (entry.kind === 'json-key') return { ...base, at: entry.at, key: entry.key };
  return { ...base, at: entry.at };
}

/** What merging one file gives. */
export interface Merged {
  /** The new text, or undefined to remove the file. */
  readonly text: string | undefined;
  /** True when the text differs from what was there. */
  readonly changed: boolean;
  /** Entries now in the file that the kit owns. */
  readonly recorded: readonly LockedEntry[];
  /** Entries left out because the user has their own value there. */
  readonly kept: readonly Notice[];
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
    if (parent === undefined || typeof parent === 'string' || Array.isArray(parent.holder))
      continue;
    const node: unknown = parent.holder[key];
    const empty = Array.isArray(node)
      ? node.length === 0
      : isObject(node) && Object.keys(node).length === 0;
    if (empty) Reflect.deleteProperty(parent.holder, key);
  }
}

/**
 * Checks that a shared JSON file can be merged.
 * @param text The file's text.
 * @returns A message when it is not a JSON object.
 */
function checkJsonFile(text: string): string | undefined {
  try {
    return isObject(JSON.parse(text)) ? undefined : 'it is not a JSON object';
  } catch {
    return 'it is not valid JSON';
  }
}

/**
 * Merges a JSON file: removes the entries the kit recorded before, then adds the new ones.
 * @param text The current text, or undefined when there is no file.
 * @param remove Entries the lock recorded in this file.
 * @param add Entries to add to this file.
 * @param created True when the kit created this file, so it goes away once empty.
 * @returns The merge, or a message when the file's shape blocks it.
 */
function mergeJson(
  text: string | undefined,
  remove: readonly LockedEntry[],
  add: readonly Entry[],
  created: boolean,
): Merged | string {
  const parsed: unknown = text === undefined ? {} : JSON.parse(text);
  if (!isObject(parsed)) return 'it is not a JSON object';
  const draft: Draft = structuredClone(parsed);
  for (const entry of remove) {
    if (entry.kind === 'line') continue;
    const reached = walkTo(draft, entry.at, false, entry.kind === 'json-key' ? 'object' : 'array');
    if (typeof reached === 'string') return reached;
    if (reached === undefined) continue;
    const holder = reached.holder;
    if (Array.isArray(holder)) {
      const index = holder.findIndex((item) => sha256(canonical(item)) === entry.hash);
      if (index !== -1) holder.splice(index, 1);
    } else if (entry.key !== undefined && entry.key in holder) {
      if (sha256(canonical(holder[entry.key])) === entry.hash) {
        Reflect.deleteProperty(holder, entry.key);
      }
    }
  }
  pruneOwned(draft, remove);
  const recorded: LockedEntry[] = [];
  const kept: Notice[] = [];
  for (const entry of add) {
    if (entry.kind === 'line') continue;
    const reached = walkTo(draft, entry.at, true, entry.kind === 'json-key' ? 'object' : 'array');
    if (typeof reached === 'string' || reached === undefined) {
      return reached ?? 'cannot reach the entry';
    }
    const holder = reached.holder;
    const record: LockedEntry =
      reached.made > 0 ? { ...lockedOf(entry), owns: reached.made } : lockedOf(entry);
    if (Array.isArray(holder)) {
      if (!holder.some((item) => sha256(canonical(item)) === record.hash)) {
        holder.push(entry.value);
      }
      recorded.push(record);
    } else if (entry.kind === 'json-key') {
      if (!(entry.key in holder)) holder[entry.key] = entry.value;
      if (sha256(canonical(holder[entry.key])) === record.hash) recorded.push(record);
      else {
        kept.push({
          code: 'user-entry-kept',
          message: `${entry.file}: "${[...entry.at, entry.key].join('.')}" has your own value; the kit left it alone`,
        });
      }
    }
  }
  const before = canonical(parsed);
  const after = canonical(draft);
  if (before === after && text !== undefined) return { text, changed: false, recorded, kept };
  if (created && Object.keys(draft).length === 0) {
    return { text: undefined, changed: text !== undefined, recorded, kept };
  }
  return { text: `${JSON.stringify(draft, null, 2)}\n`, changed: true, recorded, kept };
}

/**
 * Merges a text file of lines.
 * @param text The current text, or undefined when there is no file.
 * @param remove Entries the lock recorded in this file.
 * @param add Entries to add to this file.
 * @param created True when the kit created this file, so it goes away once empty.
 * @returns The merge.
 */
function mergeLines(
  text: string | undefined,
  remove: readonly LockedEntry[],
  add: readonly Entry[],
  created: boolean,
): Merged {
  const lines = text === undefined || text === '' ? [] : text.replace(/\n$/, '').split('\n');
  for (const entry of remove) {
    const index = lines.findIndex((line) => sha256(line) === entry.hash);
    if (index !== -1) lines.splice(index, 1);
  }
  const recorded: LockedEntry[] = [];
  for (const entry of add) {
    if (entry.kind !== 'line') continue;
    if (!lines.includes(entry.value)) lines.push(entry.value);
    recorded.push(lockedOf(entry));
  }
  const next = lines.length === 0 ? '' : `${lines.join('\n')}\n`;
  if (text !== undefined && next === text) return { text, changed: false, recorded, kept: [] };
  if (created && lines.length === 0) {
    return { text: undefined, changed: text !== undefined, recorded, kept: [] };
  }
  return { text: next, changed: true, recorded, kept: [] };
}

/**
 * Merges one shared file.
 * @param file The file, relative to the repository root.
 * @param text The current text, or undefined when there is no file.
 * @param remove Entries the lock recorded in this file.
 * @param add Entries to add to this file.
 * @param created True when the kit created this file, so it goes away once empty.
 * @returns The merge, or a message when the file's shape blocks it.
 */
export function mergeFile(
  file: string,
  text: string | undefined,
  remove: readonly LockedEntry[],
  add: readonly Entry[],
  created: boolean,
): Merged | string {
  if (file.endsWith('.json')) {
    if (text !== undefined) {
      const problem = checkJsonFile(text);
      if (problem !== undefined) return problem;
    }
    return mergeJson(text, remove, add, created);
  }
  return mergeLines(text, remove, add, created);
}
