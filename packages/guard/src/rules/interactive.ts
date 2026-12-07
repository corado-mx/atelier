// No interactive shells or REPLs: Codex and Antigravity can type into a running command later
// (Codex's `write_stdin`, Antigravity's command input), and no hook sees what they type. A shell or
// interpreter started with no script and nothing on its standard input waits for exactly that, as
// do `ssh <host>` with no command, `sudo -i`, `sudo -s` and `su` with no command.

import type { Word } from '../shell/parse.ts';
import type { Invocation } from '../shell/unwrap.ts';
import type { DenyRule } from './types.ts';

/** One program that reads commands from a terminal when given nothing to run. */
interface Interpreter {
  /** Options whose value is the code to run, such as `-c` or `--eval`. */
  readonly script: readonly string[];
  /** Other options that take a value, so the next word is not the script. */
  readonly values?: readonly string[];
  /** Options that run something and exit, such as `--version` or `--test`. */
  readonly exits?: readonly string[];
  /** Options that keep it interactive even with a script, such as `-i`. */
  readonly stay?: readonly string[];
  /** Operands that open a REPL instead of running a file, such as `deno repl`. */
  readonly repl?: readonly string[];
  /** False when it prints help, not a prompt, given nothing to run. */
  readonly idle?: boolean;
  /** True when options are whole words, matched in any case, as in PowerShell. */
  readonly words?: boolean;
}

/** Options most programs answer and then exit. */
const HELP = ['--version', '--help'];

/** A POSIX shell: `-c` gives the script, `-o` and `-O` take a value. */
const SHELL: Interpreter = {
  script: ['-c'],
  values: ['-o', '-O', '--rcfile', '--init-file'],
  exits: HELP,
  stay: ['-i'],
};

/** Shells and interpreters, by program name. */
const INTERPRETERS: Readonly<Record<string, Interpreter>> = {
  sh: SHELL,
  bash: SHELL,
  zsh: SHELL,
  dash: SHELL,
  ksh: SHELL,
  mksh: SHELL,
  ash: SHELL,
  csh: SHELL,
  tcsh: SHELL,
  fish: {
    script: ['-c', '--command'],
    values: ['-C', '--init-command'],
    exits: [...HELP, '-v', '-h', '-n', '--no-execute'],
    stay: ['-i', '--interactive'],
  },
  pwsh: {
    script: [
      '-c',
      '-command',
      '-f',
      '-file',
      '-e',
      '-ec',
      '-encodedcommand',
      '-cwa',
      '-commandwithargs',
    ],
    values: [
      '-ex',
      '-ep',
      '-executionpolicy',
      '-wd',
      '-workingdirectory',
      '-of',
      '-outputformat',
      '-if',
      '-inputformat',
      '-w',
      '-windowstyle',
      '-settingsfile',
      '-configurationname',
    ],
    exits: ['-v', '-version', '-h', '-help', '-?'],
    stay: ['-noexit', '-i', '-interactive'],
    words: true,
  },
  python: {
    script: ['-c', '-m'],
    values: ['-W', '-X'],
    exits: [...HELP, '-h', '-V', '-?'],
    stay: ['-i'],
  },
  python3: {
    script: ['-c', '-m'],
    values: ['-W', '-X'],
    exits: [...HELP, '-h', '-V', '-?'],
    stay: ['-i'],
  },
  ipython: { script: ['-c', '-m'], exits: [...HELP, '-h'], stay: ['-i'] },
  node: {
    script: ['-e', '-p', '--eval', '--print'],
    values: [
      '-r',
      '--require',
      '--import',
      '--loader',
      '--experimental-loader',
      '--input-type',
      '-C',
      '--conditions',
    ],
    exits: [...HELP, '-v', '-h', '-c', '--check', '--test', '--run', '--v8-options'],
    stay: ['-i', '--interactive'],
  },
  deno: { script: [], exits: [...HELP, '-V', '-h'], repl: ['repl'] },
  bun: {
    script: ['-e', '--eval', '-p', '--print'],
    exits: [...HELP, '-v', '-h'],
    repl: ['repl'],
    idle: false,
  },
  // `-i` edits files in place for ruby and perl; with no script they read the program from stdin.
  ruby: { script: ['-e'], values: ['-I', '-r', '-C', '-E'], exits: [...HELP, '-v', '-h', '-c'] },
  irb: { script: [], exits: [...HELP, '-v', '-h'] },
  perl: {
    script: ['-e', '-E'],
    values: ['-I', '-M', '-m'],
    exits: [...HELP, '-v', '-V', '-h', '-c'],
  },
  php: {
    script: ['-r', '-f'],
    values: ['-c', '-d', '-z'],
    exits: [...HELP, '-v', '-h', '-i', '-m', '-l'],
    stay: ['-a', '--interactive'],
  },
  lua: { script: ['-e'], values: ['-l'], exits: ['-v'], stay: ['-i'] },
};

/** What a program's leading options say, read up to the first operand. */
interface Leading {
  /** Option names, short clusters split into letters, long options without `=value`. */
  readonly options: readonly string[];
  /** The first operand, `-` included, or undefined when there is none. */
  readonly operand: string | undefined;
}

/**
 * Reads a program's options up to its first operand: options after it belong to the script.
 * @param args The arguments.
 * @param valued Options that take a value: the script options and the other valued ones.
 * @param words True when options are whole words in any case, as in PowerShell.
 * @returns The options and the first operand.
 */
function leading(args: readonly Word[], valued: readonly string[], words = false): Leading {
  const options: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const text = args[i]?.value ?? '';
    if (text === '--') return { options, operand: args[i + 1]?.value };
    if (text === '-' || !/^[-+]./.test(text)) return { options, operand: text };
    if (words) {
      const name = (text.split(':')[0] ?? text).toLowerCase();
      options.push(name);
      if (valued.includes(name)) i += 1;
    } else if (text.startsWith('--')) {
      const name = text.split('=')[0] ?? text;
      options.push(name);
      if (!text.includes('=') && valued.includes(name)) i += 1;
    } else {
      for (let j = 1; j < text.length; j += 1) {
        const name = `-${text.charAt(j)}`;
        options.push(name);
        if (valued.includes(name)) {
          // The rest of the word is the value; with nothing left, the next word is.
          if (j === text.length - 1) i += 1;
          break;
        }
      }
    }
  }
  return { options, operand: undefined };
}

/**
 * Tells whether a program reads its standard input from somewhere other than the terminal.
 * @param inv The program.
 * @returns True for a pipe, a here-document or an input redirect.
 */
function fedInput(inv: Invocation): boolean {
  return (
    inv.piped ||
    inv.heredoc !== undefined ||
    inv.redirects.some((redirect) => ['<', '<<', '<<-', '<<<', '<>'].includes(redirect.op))
  );
}

/**
 * Tells whether a shell or interpreter waits for commands on a terminal.
 * @param inv The program.
 * @param interpreter What its options mean.
 * @returns True for an interactive shell or REPL.
 */
function interpreterWaits(inv: Invocation, interpreter: Interpreter): boolean {
  const { options, operand } = leading(
    inv.args,
    [...interpreter.script, ...(interpreter.values ?? [])],
    interpreter.words,
  );
  /** Tells whether any leading option is one of the names. */
  const has = (names: readonly string[] | undefined): boolean =>
    options.some((name) => (names ?? []).includes(name));
  if (has(interpreter.script) || has(interpreter.exits)) return false;
  if (has(interpreter.stay)) return true;
  if (operand !== undefined && operand !== '-') return (interpreter.repl ?? []).includes(operand);
  // No script, or `-` (the program on stdin): it waits unless something feeds its input.
  if (operand === undefined && interpreter.idle === false) return false;
  return !fedInput(inv);
}

/** `ssh` options that take a value. */
const SSH_VALUED = 'BbcDEeFIiJLlmOopQRSWw'.split('').map((letter) => `-${letter}`);

/** `ssh` options that run no remote shell: no command, print and exit, or forward only. */
const SSH_NO_SHELL = ['-N', '-V', '-G', '-O', '-Q', '-W'];

/** `sudo` options that take a value. */
const SUDO_VALUED = 'ugCDhprtTUR'.split('').map((letter) => `-${letter}`);

/**
 * Tells whether a remote or switched-user shell waits for commands on a terminal. The unwrapper
 * returns `ssh` and `sudo` as programs only when they name no command.
 * @param inv The program.
 * @returns True for `ssh <host>`, `sudo -i`, `sudo -s` or `su` with no command.
 */
function shellWaits(inv: Invocation): boolean {
  if (fedInput(inv)) return false;
  switch (inv.name) {
    case 'ssh': {
      const { options, operand } = leading(inv.args, SSH_VALUED);
      return operand !== undefined && !options.some((o) => SSH_NO_SHELL.includes(o));
    }
    case 'sudo':
    case 'doas': {
      const { options, operand } = leading(
        inv.args,
        inv.name === 'sudo' ? SUDO_VALUED : ['-u', '-C'],
      );
      const shell = ['-i', '-s', '--login', '--shell'];
      return operand === undefined && options.some((o) => shell.includes(o));
    }
    case 'su': {
      // su reads options after its operands too, as in `su - root -c id`.
      const words = inv.args.map((arg) => arg.value);
      return !words.some(
        (word) =>
          /^-[a-zA-Z]*[chV]/.test(word) ||
          /^--(?:command|session-command|help|version)(?:=|$)/.test(word),
      );
    }
    default:
      return false;
  }
}

/**
 * Tells whether a program waits for commands typed in later.
 * @param inv The program.
 * @returns True for an interactive shell, REPL or login.
 */
function interactive(inv: Invocation): boolean {
  const interpreter = INTERPRETERS[inv.name];
  return interpreter === undefined ? shellWaits(inv) : interpreterWaits(inv, interpreter);
}

/** Denies a shell or REPL that would wait for commands no hook can see. */
export const noInteractive: DenyRule = {
  id: 'no-interactive-shells',
  title: 'Deny interactive shells, REPLs and logins, whose later input no hook sees',
  profile: 'core',
  event: 'PreToolUse',
  tools: ['shell'],
  check(call) {
    return call.programs
      .filter(interactive)
      .map(
        (inv) =>
          `${inv.name} with nothing to run waits for commands typed in later, which no hook checks. Run one command, or give it a script (\`bash -c '...'\`, \`python script.py\`, \`ssh host 'cmd'\`).`,
      );
  },
};
