// Turns a command line into the programs it runs. Wrappers such as `env`, `sudo`, `timeout`,
// `xargs`, `sh -c`, `bws run --` and `ssh <host>` are peeled off, so a rule sees `git push` even
// when it is written as `bws run -- bash -c 'git push'`.

import { afterOptions, type OptionSpec } from './options.ts';
import { MAX_DEPTH, parseShell, ShellSyntaxError } from './parse.ts';
import type { Redirect, SimpleCommand, Word } from './parse.ts';

/** One program the command line runs. */
export interface Invocation {
  /** Program name: the last path segment, lower case, without `.exe`. Empty for a bare redirection. */
  readonly name: string;
  /** Arguments after the program name. */
  readonly args: readonly Word[];
  /** Variables set for this program: `NAME=value` prefixes and `env` assignments. */
  readonly env: ReadonlyMap<string, string>;
  /** Redirections that apply to the program. */
  readonly redirects: readonly Redirect[];
  /** Wrappers peeled off to reach the program, outermost first, such as `bash -c`. */
  readonly via: readonly string[];
  /** True when the program gets more arguments at run time, as under `xargs`. */
  readonly openArgs: boolean;
  /** The here-document the program reads, if any, such as a patch for `apply_patch`. */
  readonly heredoc: string | undefined;
  /** True when that here-document expands variables or substitutions, so its text is not final. */
  readonly heredocDynamic: boolean;
  /** True when the program reads a pipe on its standard input. */
  readonly piped: boolean;
}

/** Shells that run a script given with `-c`. */
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'ash', 'fish']);

/** Words that open or close a compound command; the program comes after them. */
const RESERVED = new Set([
  'if',
  'then',
  'else',
  'elif',
  'fi',
  'do',
  'done',
  'while',
  'until',
  'esac',
  '!',
  '{',
  '}',
]);

/** Compound command headers that run nothing themselves. */
const HEADERS = new Set(['for', 'select', 'case', 'function']);

/** Value-taking options of the simple wrappers, keyed by wrapper name. */
const WRAPPERS: Readonly<Record<string, OptionSpec>> = {
  sudo: { short: 'ugCDhprtTU', long: ['--user', '--group', '--chdir', '--prompt', '--host'] },
  doas: { short: 'uC', long: [] },
  nohup: { short: '', long: [] },
  builtin: { short: '', long: [] },
  exec: { short: 'a', long: [] },
  nice: { short: 'n', long: ['--adjustment'] },
  stdbuf: { short: 'ioe', long: ['--input', '--output', '--error'] },
  time: { short: 'fo', long: ['--format', '--output'] },
  command: { short: '', long: [] },
  setsid: { short: '', long: [] },
};

/** Value-taking options of `flock`. */
const FLOCK: OptionSpec = { short: 'wE', long: ['--timeout', '--wait', '--conflict-exit-code'] };

/** `find` actions that run a command, ended by `;` or `+`. */
const FIND_EXEC = new Set(['-exec', '-execdir', '-ok', '-okdir']);

/** Value-taking options of `timeout`. */
const TIMEOUT: OptionSpec = { short: 'sk', long: ['--signal', '--kill-after'] };

/** Value-taking options of `xargs`. */
const XARGS: OptionSpec = {
  short: 'aEILnPsd',
  long: ['--arg-file', '--delimiter', '--max-args', '--max-procs', '--max-chars', '--max-lines'],
};

/** Value-taking options of `ssh`. */
const SSH: OptionSpec = { short: 'BbcDEeFIiJLlmOopQRSWw', long: [] };

/** Value-taking options of `bws` and `bws run`. */
const BWS: OptionSpec = {
  short: 'tocfpu',
  long: [
    '--access-token',
    '--output',
    '--color',
    '--profile',
    '--server-url',
    '--config-file',
    '--project-id',
    '--shell',
  ],
};

/** Value-taking options of a shell started with `-c`. */
const SHELL_OPTIONS: OptionSpec = { short: 'oO', long: ['--rcfile', '--init-file'] };

/** Value-taking options of `env`. */
const ENV: OptionSpec = { short: 'uCS', long: ['--unset', '--chdir', '--split-string'] };

/** Where unwrapping is, carried down through wrappers. */
interface Frame {
  /** Substitution and wrapper depth. */
  readonly depth: number;
  /** Wrappers peeled off so far. */
  readonly via: readonly string[];
  /** Variables set so far. */
  readonly env: ReadonlyMap<string, string>;
  /** Redirections of the outer command. */
  readonly redirects: readonly Redirect[];
  /** Here-document body of the outer command. */
  readonly heredoc: string | undefined;
  /** True when that body expands variables or substitutions. */
  readonly heredocDynamic: boolean;
  /** True once an `xargs` was peeled off. */
  readonly openArgs: boolean;
  /** True when the outer command reads a pipe. */
  readonly piped: boolean;
}

/**
 * Lists every program a command line runs, wrappers peeled off.
 * @param source The command line.
 * @returns The programs in reading order.
 * @throws {ShellSyntaxError} When the line cannot be split or nests too deeply.
 */
export function invocations(source: string): Invocation[] {
  return fromSource(source, {
    depth: 0,
    via: [],
    env: new Map(),
    redirects: [],
    heredoc: undefined,
    heredocDynamic: false,
    openArgs: false,
    piped: false,
  });
}

/**
 * Lists the programs a piece of shell text runs.
 * @param source Shell text.
 * @param frame Where unwrapping is.
 * @returns The programs.
 */
function fromSource(source: string, frame: Frame): Invocation[] {
  if (frame.depth > MAX_DEPTH) throw new ShellSyntaxError('the command nests wrappers too deeply');
  return parseShell(source, frame.depth).flatMap((cmd) => fromCommand(cmd, frame));
}

/**
 * Lists the programs one simple command runs.
 * @param cmd The command.
 * @param outer Where unwrapping is.
 * @returns The programs.
 */
function fromCommand(cmd: SimpleCommand, outer: Frame): Invocation[] {
  let words = cmd.words;
  while (
    words[0] !== undefined &&
    RESERVED.has(words[0].value) &&
    words[0].raw === words[0].value
  ) {
    words = words.slice(1);
  }
  if (words[0] !== undefined && HEADERS.has(words[0].value)) return [];
  const env = new Map(outer.env);
  while (words[0] !== undefined && isAssignment(words[0])) {
    const [name, value] = splitAssignment(words[0]);
    env.set(name, value);
    words = words.slice(1);
  }
  const frame: Frame = {
    ...outer,
    env,
    redirects: [...outer.redirects, ...cmd.redirects],
    heredoc: cmd.heredoc ?? outer.heredoc,
    heredocDynamic: cmd.heredoc === undefined ? outer.heredocDynamic : cmd.heredocDynamic,
    piped: cmd.piped || outer.piped,
  };
  return fromWords(words, frame);
}

/**
 * Lists the programs a list of words runs, peeling one wrapper at a time.
 * @param words The program name and its arguments.
 * @param frame Where unwrapping is.
 * @returns The programs.
 */
function fromWords(words: readonly Word[], frame: Frame): Invocation[] {
  const first = words[0];
  const plain: Invocation = {
    name: first === undefined ? '' : programName(first.value),
    args: words.slice(1),
    env: frame.env,
    redirects: frame.redirects,
    via: frame.via,
    openArgs: frame.openArgs,
    heredoc: frame.heredoc,
    heredocDynamic: frame.heredocDynamic,
    piped: frame.piped,
  };
  if (first === undefined) return frame.redirects.length > 0 ? [plain] : [];
  const name = plain.name;
  const args = plain.args;
  /** Builds the frame one wrapper deeper. */
  const deeper = (label: string, extra: Partial<Frame> = {}): Frame => ({
    ...frame,
    ...extra,
    depth: frame.depth + 1,
    via: [...frame.via, label],
  });
  if (frame.depth > MAX_DEPTH) throw new ShellSyntaxError('the command nests wrappers too deeply');

  const spec = WRAPPERS[name];
  if (spec !== undefined) {
    if (name === 'command' && args.some((arg) => /^-[a-zA-Z]*[vV]/.test(arg.value))) return [plain];
    const rest = afterOptions(args, { short: spec.short, long: spec.long });
    let inner = name === 'nice' && /^-\d+$/.test(rest[0]?.value ?? '') ? rest.slice(1) : rest;
    const env = new Map(frame.env);
    if (name === 'sudo' || name === 'doas') {
      while (inner[0] !== undefined && isAssignment(inner[0], true)) {
        const [key, value] = splitAssignment(inner[0]);
        env.set(key, value);
        inner = inner.slice(1);
      }
    }
    return inner.length === 0 ? [plain] : fromWords(inner, deeper(name, { env }));
  }
  switch (name) {
    case 'env':
      return fromEnv(args, frame, plain);
    case 'timeout': {
      const rest = afterOptions(args, TIMEOUT).slice(1);
      return rest.length === 0 ? [plain] : fromWords(rest, deeper('timeout'));
    }
    case 'xargs': {
      const rest = afterOptions(args, XARGS);
      const inner = rest.length === 0 ? [word('echo')] : rest;
      return fromWords(inner, deeper('xargs', { openArgs: true }));
    }
    case 'eval':
      return fromSource(joined(args), deeper('eval'));
    case 'flock': {
      const rest = afterOptions(args, FLOCK).slice(1);
      if (['-c', '--command'].includes(rest[0]?.value ?? '')) {
        return fromSource(rest[1]?.value ?? '', deeper('flock -c'));
      }
      return rest.length === 0 ? [plain] : fromWords(rest, deeper('flock'));
    }
    case 'find':
      return [plain, ...fromFind(args, deeper('find -exec'))];
    case 'bws':
      return fromBws(args, frame, plain);
    case 'ssh': {
      const rest = afterOptions(args, SSH);
      if (rest.length <= 1) return [plain];
      return fromSource(joined(rest.slice(1)), deeper('ssh'));
    }
    default:
      if (SHELLS.has(name)) return fromShell(args, frame, plain);
      return [plain];
  }
}

/**
 * Peels `env`: options, then `NAME=value` words, then the command. With no command, `env`
 * prints the environment, so it is returned as a program itself.
 * @param args Arguments after `env`.
 * @param frame Where unwrapping is.
 * @param plain `env` as a program, for when it runs no command.
 * @returns The programs.
 */
function fromEnv(args: readonly Word[], frame: Frame, plain: Invocation): Invocation[] {
  const env = new Map(frame.env);
  let i = 0;
  let split: string | undefined;
  let optionsDone = false;
  while (i < args.length) {
    const arg = args[i];
    if (arg === undefined) break;
    const text = arg.value;
    if (text === '--' && !optionsDone) {
      optionsDone = true;
      i += 1;
      continue;
    }
    const cluster = optionsDone ? null : /^-([a-zA-Z]*)S(.*)$/.exec(text);
    if (text === '--split-string' || text.startsWith('--split-string=') || cluster !== null) {
      const attached = text.startsWith('--split-string=')
        ? text.slice('--split-string='.length)
        : (cluster?.[2] ?? '');
      split = attached !== '' ? attached : args[i + 1]?.value;
      i += attached !== '' ? 1 : 2;
      break;
    }
    if (!optionsDone && text.startsWith('-')) {
      const takesValue = ENV.long.includes(text) || /^-[a-zA-Z]*[uC]$/.test(text);
      i += takesValue ? 2 : 1;
      continue;
    }
    if (isAssignment(arg, true)) {
      const [name, value] = splitAssignment(arg);
      env.set(name, value);
      i += 1;
      continue;
    }
    break;
  }
  const next: Frame = { ...frame, env, depth: frame.depth + 1, via: [...frame.via, 'env'] };
  if (split !== undefined) {
    return fromSource([split, ...args.slice(i).map((arg) => arg.raw)].join(' '), next);
  }
  const rest = args.slice(i);
  return rest.length === 0 ? [{ ...plain, env }] : fromWords(rest, next);
}

/**
 * Peels `bws run [options] -- <command>`. bws joins the command's words with spaces and runs
 * them with `sh -c`, so the joined text is parsed as shell again.
 * @param args Arguments after `bws`.
 * @param frame Where unwrapping is.
 * @param plain `bws` as a program, for its other subcommands.
 * @returns The programs.
 */
function fromBws(args: readonly Word[], frame: Frame, plain: Invocation): Invocation[] {
  const rest = afterOptions(args, BWS);
  if (rest[0]?.value !== 'run') return [plain];
  const command = afterOptions(rest.slice(1), BWS);
  if (command.length === 0) return [plain];
  return fromSource(joined(command), {
    ...frame,
    depth: frame.depth + 1,
    via: [...frame.via, 'bws run --'],
  });
}

/**
 * Peels a shell: `bash -c '<script>'` parses the script; `bash` reading a here-document parses
 * the document. A shell running a script file is returned as is.
 * @param args Arguments after the shell name.
 * @param frame Where unwrapping is.
 * @param plain The shell as a program.
 * @returns The programs.
 */
function fromShell(args: readonly Word[], frame: Frame, plain: Invocation): Invocation[] {
  let command = false;
  let i = 0;
  while (i < args.length) {
    const text = args[i]?.value ?? '';
    if (text === '--') {
      i += 1;
      break;
    }
    if (!/^[-+]./.test(text)) break;
    if (!text.startsWith('--') && text.slice(1).includes('c')) command = true;
    i += SHELL_OPTIONS.long.includes(text) || /^[-+][a-zA-Z]*[oO]$/.test(text) ? 2 : 1;
  }
  const operands = args.slice(i);
  if (command) {
    const script = operands[0];
    if (script === undefined) return [plain];
    return fromSource(script.value, {
      ...frame,
      depth: frame.depth + 1,
      via: [...frame.via, `${plain.name} -c`],
    });
  }
  if (operands.length === 0 && frame.heredoc !== undefined) {
    return fromSource(frame.heredoc, {
      ...frame,
      heredoc: undefined,
      heredocDynamic: false,
      depth: frame.depth + 1,
      via: [...frame.via, `${plain.name} <<`],
    });
  }
  return [plain];
}

/**
 * Lists the programs `find -exec <command> ;` (or `+`) runs, for each exec action.
 * @param args Arguments after `find`.
 * @param frame Where unwrapping is, one level deeper.
 * @returns The programs.
 */
function fromFind(args: readonly Word[], frame: Frame): Invocation[] {
  const found: Invocation[] = [];
  for (let i = 0; i < args.length; i += 1) {
    if (!FIND_EXEC.has(args[i]?.value ?? '')) continue;
    const end = args.findIndex((arg, at) => at > i && (arg.value === ';' || arg.value === '+'));
    const command = args.slice(i + 1, end === -1 ? args.length : end);
    found.push(...fromWords(command, frame));
    i = end === -1 ? args.length : end;
  }
  return found;
}

/**
 * Tells whether a word is a `NAME=value` assignment.
 * @param word The word.
 * @param byValue True where quotes were already removed by the shell, as in `env 'A=1' cmd`;
 *   false for a shell prefix, where a quoted `'A=1'` is a program name.
 * @returns True for an assignment.
 */
function isAssignment(word: Word, byValue = false): boolean {
  return /^[A-Za-z_]\w*\+?=/.test(byValue ? word.value : word.raw);
}

/**
 * Splits an assignment word.
 * @param word The word.
 * @returns The name and the value.
 */
function splitAssignment(word: Word): [string, string] {
  const eq = word.value.indexOf('=');
  return [word.value.slice(0, eq).replace(/\+$/, ''), word.value.slice(eq + 1)];
}

/**
 * Reads a program name: the last path segment, lower case, without `.exe`.
 * @param text The first word of a command.
 * @returns The program name.
 */
function programName(text: string): string {
  const last = text.split(/[\\/]/).at(-1) ?? text;
  return last.toLowerCase().replace(/\.exe$/, '');
}

/**
 * Joins words with spaces, as `eval`, `ssh` and `bws run` do before a shell reads them.
 * @param words The words.
 * @returns The joined text.
 */
function joined(words: readonly Word[]): string {
  return words.map((part) => part.value).join(' ');
}

/**
 * Builds a plain word.
 * @param text The text.
 * @returns The word.
 */
function word(text: string): Word {
  return { value: text, raw: text, dynamic: false, variables: [] };
}
