// Guard self-protection: no edits to the files that register and run the guards.

import { gitCall } from '../git.ts';
import { patchPaths } from '../host.ts';
import { guardFileKind, holdsGuardFiles, resolvePath } from '../paths.ts';
import { basename, join } from 'node:path';
import { hasOption, splitArgs } from '../shell/options.ts';
import type { Word } from '../shell/parse.ts';
import type { Invocation } from '../shell/unwrap.ts';
import type { Context, DenyRule } from './types.ts';
import { programFolders } from './where.ts';

/** Redirections that write their target. */
const WRITE_REDIRECTS = new Set(['>', '>>', '>|', '&>', '&>>', '<>']);

/** Programs that write or remove every operand. */
const WRITES_ALL = new Set([
  'rm',
  'rmdir',
  'unlink',
  'shred',
  'truncate',
  'touch',
  'chmod',
  'chown',
  'chgrp',
  'tee',
  'remove-item',
  'set-content',
  'add-content',
  'out-file',
]);

/** Programs that write their last operand, and remove their sources when they move. */
const COPIES = new Set(['cp', 'mv', 'install', 'ln', 'rsync', 'copy-item', 'move-item']);

/** Value-taking options of the programs above that matter for finding operands. */
const VALUE_OPTIONS = { short: 'tSgmo', long: ['--target-directory', '--suffix', '--mode'] };

/**
 * Programs Codex runs as its patch tool when the shell calls them: `apply_patch` and `applypatch`
 * (codex-rs/apply-patch/src/invocation.rs at 2d42293), with the patch as a here-document or the
 * first argument. Each file the patch names is written.
 */
const PATCHERS = new Set(['apply_patch', 'applypatch']);

/** Programs that remove what they name. */
const REMOVES = new Set(['rm', 'rmdir', 'unlink', 'shred', 'remove-item']);

/** A path a program writes, removes, or copies into. */
interface Written {
  /** The path as written. */
  readonly word: Word;
  /** True when the program removes or moves the path away. */
  readonly removes: boolean;
  /** For a copy or move target that may be a folder: the sources that land inside it. */
  readonly sources: readonly Word[];
  /** True when the target cannot be read, such as a patch built at run time. */
  readonly unknown?: boolean;
}

/**
 * Builds a written path.
 * @param word The path.
 * @param removes True when the path is removed.
 * @param sources Sources that may land inside it.
 * @returns The written path.
 */
function written(word: Word, removes = false, sources: readonly Word[] = []): Written {
  return { word, removes, sources };
}

/** An in-place editor: how to tell it edits in place, and which options give its script. */
interface InPlaceEditor {
  /**
   * Tells whether the arguments ask for an in-place edit.
   * @param words The argument values.
   * @returns True for an in-place edit.
   */
  readonly inPlace: (words: readonly string[]) => boolean;
  /** Value-taking options. */
  readonly spec: { readonly short: string; readonly long: readonly string[] };
  /** Options that give the script, so the first operand is already a file. */
  readonly scriptOptions: readonly string[];
}

/** `-i` or `--in-place`, alone or in a short cluster. */
const DASH_I = (words: readonly string[]): boolean =>
  words.some((word) => /^(?:-[a-zA-Z]*i|--in-place)/.test(word));

/** awk's in-place extension: `-i inplace`, `-iinplace` or `--include=inplace`. */
const AWK_INPLACE = (words: readonly string[]): boolean =>
  words.some(
    (word, i) =>
      word === '-iinplace' ||
      word === '--include=inplace' ||
      (['-i', '--include'].includes(word) && words[i + 1] === 'inplace'),
  );

/** sed's options. */
const SED: InPlaceEditor = {
  inPlace: DASH_I,
  spec: { short: 'efl', long: ['--expression', '--file', '--line-length'] },
  scriptOptions: ['-e', '-f', '--expression', '--file'],
};

/** awk's options. */
const AWK: InPlaceEditor = {
  inPlace: AWK_INPLACE,
  spec: { short: 'fvFi', long: ['--file', '--assign', '--field-separator', '--include'] },
  scriptOptions: ['-f', '--file'],
};

/** Programs that edit files in place, by name. */
const IN_PLACE: Readonly<Record<string, InPlaceEditor>> = {
  sed: SED,
  gsed: SED,
  perl: { inPlace: DASH_I, spec: { short: 'eEIM', long: [] }, scriptOptions: ['-e', '-E'] },
  ruby: { inPlace: DASH_I, spec: { short: 'eErI', long: [] }, scriptOptions: ['-e'] },
  awk: AWK,
  gawk: AWK,
};

/**
 * Lists the files an in-place `sed` or `perl` edits: its operands, less the script in front
 * unless `-e` or `-f` gave the script.
 * @param inv The program.
 * @returns The files, or none when it does not edit in place.
 */
function inPlaceFiles(inv: Invocation): Word[] {
  const editor = IN_PLACE[inv.name];
  if (editor === undefined || !editor.inPlace(inv.args.map((arg) => arg.value))) return [];
  const split = splitArgs(inv.args, editor.spec);
  const given = hasOption(split, ...editor.scriptOptions);
  return [...(given ? split.operands : split.operands.slice(1))];
}

/**
 * Lists the paths a program writes or removes.
 * @param inv The program.
 * @returns The paths.
 */
function writtenPaths(inv: Invocation): Written[] {
  const paths: Written[] = [];
  for (const redirect of inv.redirects) {
    if (WRITE_REDIRECTS.has(redirect.op) && redirect.target !== undefined) {
      paths.push(written(redirect.target));
    }
  }
  const split = splitArgs(inv.args, VALUE_OPTIONS);
  const operands = split.operands;
  if (WRITES_ALL.has(inv.name)) {
    paths.push(...operands.map((word) => written(word, REMOVES.has(inv.name))));
  }
  if (COPIES.has(inv.name)) {
    const option = split.options.find((o) => ['-t', '--target-directory'].includes(o.name));
    const target = option?.value ?? operands.at(-1);
    const sources = option?.value === undefined ? operands.slice(0, -1) : operands;
    const moves = inv.name === 'mv' || inv.name === 'move-item';
    if (moves) paths.push(...sources.map((word) => written(word, true)));
    if (target !== undefined) paths.push(written(target, false, sources));
  }
  paths.push(...inPlaceFiles(inv).map((word) => written(word)));
  if (PATCHERS.has(inv.name)) {
    const arg = inv.args[0];
    const patch = inv.heredoc ?? arg?.value ?? '';
    const dynamic = inv.heredoc === undefined ? (arg?.dynamic ?? false) : inv.heredocDynamic;
    // A patch built at run time, or fed some other way, names files no one can read beforehand.
    if (dynamic || patch === '') {
      const value = 'the patch';
      paths.push({
        ...written({ value, raw: value, dynamic: true, variables: [] }),
        unknown: true,
      });
    } else {
      paths.push(
        ...patchPaths(patch).map((value) =>
          written({ value, raw: value, dynamic: false, variables: [] }, true),
        ),
      );
    }
  }
  if (inv.name === 'dd') {
    for (const arg of inv.args) {
      if (arg.value.startsWith('of=')) paths.push(written({ ...arg, value: arg.value.slice(3) }));
    }
  }
  const git = gitCall(inv);
  if (git !== undefined && ['rm', 'mv', 'update-index'].includes(git.sub)) {
    const gitOperands = splitArgs(git.args, { short: '', long: [] }).operands;
    paths.push(...gitOperands.map((word) => written(word, git.sub !== 'update-index')));
  }
  return paths;
}

/**
 * Names why a written path is refused.
 * @param path The written path.
 * @param folder The folder the program runs in.
 * @param ctx What the rule can read.
 * @returns The reason, or undefined when the path may be written.
 */
function refusal(path: Written, folder: string, ctx: Context): string | undefined {
  if (path.unknown === true) {
    return 'the patch is built at run time or read from elsewhere, so the files it changes are unknown';
  }
  const home = ctx.ports.env['HOME'];
  const absolute = resolvePath(path.word.value, folder, home);
  const root = rootOrNothing(ctx);
  const kind = guardFileKind(absolute, root);
  if (kind !== undefined) return `${path.word.value} is ${kind}`;
  for (const source of path.sources) {
    const inside = join(absolute, basename(source.value));
    const landed = guardFileKind(inside, root);
    if (landed !== undefined)
      return `${path.word.value}/${basename(source.value)} would be ${landed}`;
  }
  if (path.removes && holdsGuardFiles(absolute, root)) {
    return `${path.word.value} is or holds the guard files`;
  }
  return undefined;
}

/**
 * Reads the repository root, or nothing when git cannot run: then files known by name alone count
 * everywhere, which errs toward refusing.
 * @param ctx What the rule can read.
 * @returns The root, or undefined.
 */
function rootOrNothing(ctx: Context): string | undefined {
  try {
    return ctx.repo.root();
  } catch {
    return undefined;
  }
}

/** Denies edits to the guard's own files, except through `atelier install` or `sync`. */
export const selfProtection: DenyRule = {
  id: 'guard-self-protection',
  title: 'Deny changes to hook settings, the bundled guard, the kit lock and the MCP list',
  profile: 'core',
  event: 'PreToolUse',
  tools: ['shell', 'edit', 'write'],
  check(call, ctx) {
    const advice =
      'These files register and run the guards. Change them only with `atelier install` or `atelier sync`, or ask a person.';
    if (call.tool.kind !== 'shell') {
      const root = rootOrNothing(ctx);
      return call.tool.paths.flatMap((path) => {
        const kind = guardFileKind(path, root);
        return kind === undefined ? [] : [`${path} is ${kind}. ${advice}`];
      });
    }
    const folders = programFolders(call.programs, ctx.cwd, ctx.ports.env['HOME']);
    return call.programs.flatMap((inv, index) => {
      // A folder a variable decides is unknown: guard paths still match by their own segments.
      const folder = folders[index] ?? '/unknown-folder';
      return writtenPaths(inv).flatMap((path) => {
        const reason = refusal(path, folder, ctx);
        return reason === undefined ? [] : [`${reason}. ${advice}`];
      });
    });
  },
};
