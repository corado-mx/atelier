// No interactive shells or REPLs: Codex and Antigravity can type into a running command later
// (Codex's `write_stdin`, Antigravity's command input), and no hook sees what they type. A shell or
// interpreter started with no script and nothing on its standard input waits for exactly that.

import { hasOption, splitArgs } from '../shell/options.ts';
import type { Invocation } from '../shell/unwrap.ts';
import type { DenyRule } from './types.ts';

/** One interpreter: the options that give it a script, and operands that start a REPL. */
interface Interpreter {
  /** Options whose value is the script, such as `-c` or `-e`. */
  readonly script: readonly string[];
  /** Operands that open a REPL instead of running a file, such as `deno repl`. */
  readonly repl: readonly string[];
  /** Options that keep it interactive even with something to run, such as `-i`. */
  readonly stay?: readonly string[];
}

/** A shell: `-c` gives the script. */
const SHELL: Interpreter = { script: ['-c'], repl: [] };

/** Shells and interpreters that read commands from a terminal when given nothing to run. */
const INTERPRETERS: Readonly<Record<string, Interpreter>> = {
  sh: SHELL,
  bash: SHELL,
  zsh: SHELL,
  dash: SHELL,
  ksh: SHELL,
  mksh: SHELL,
  ash: SHELL,
  fish: SHELL,
  csh: SHELL,
  tcsh: SHELL,
  pwsh: { script: ['-c', '-command', '-file', '-f'], repl: [] },
  python: { script: ['-c', '-m'], repl: [] },
  python3: { script: ['-c', '-m'], repl: [] },
  ipython: { script: ['-c', '-m'], repl: [] },
  node: { script: ['-e', '-p', '--eval', '--print'], repl: [] },
  deno: { script: [], repl: ['repl'] },
  bun: { script: ['-e', '--eval', '-p', '--print'], repl: ['repl'] },
  // `-i` edits files in place for ruby and perl.
  ruby: { script: ['-e'], repl: [], stay: [] },
  irb: { script: [], repl: [] },
  perl: { script: ['-e', '-E'], repl: [], stay: [] },
  php: { script: ['-r'], repl: [], stay: ['-a', '--interactive'] },
  lua: { script: ['-e'], repl: [] },
};

/** Options that keep most interpreters interactive even with something to run. */
const INTERACTIVE = ['-i', '--interactive'];

/**
 * Tells whether a program waits for commands on a terminal: it has no script, no file to run and
 * nothing on its standard input, or it is told to stay interactive.
 * @param inv The program.
 * @returns True for an interactive shell or REPL.
 */
function interactive(inv: Invocation): boolean {
  const interpreter = INTERPRETERS[inv.name];
  if (interpreter === undefined) return false;
  const words = inv.args.map((arg) => arg.value.toLowerCase());
  const split = splitArgs(inv.args, { short: '', long: [] });
  const operands = split.operands.map((word) => word.value);
  const scripted = interpreter.script.some((option) => words.includes(option));
  const stay = interpreter.stay ?? INTERACTIVE;
  if (words.some((word) => stay.includes(word)) && !scripted) return true;
  if (operands.some((word) => interpreter.repl.includes(word))) return true;
  if (scripted || operands.length > 0 || hasOption(split, '--version', '--help', '-v', '-V')) {
    return false;
  }
  const stdin =
    inv.piped ||
    inv.heredoc !== undefined ||
    inv.redirects.some((redirect) => ['<', '<<', '<<-', '<<<', '<>'].includes(redirect.op));
  return !stdin;
}

/** Denies a shell or REPL that would wait for commands no hook can see. */
export const noInteractive: DenyRule = {
  id: 'no-interactive-shells',
  title: 'Deny interactive shells and REPLs, whose later input no hook sees',
  profile: 'core',
  event: 'PreToolUse',
  tools: ['shell'],
  check(call) {
    return call.programs
      .filter(interactive)
      .map(
        (inv) =>
          `${inv.name} with no script waits for commands typed in later, which no hook checks. Run one command, or give it a script (\`bash -c '...'\`, \`python script.py\`).`,
      );
  },
};
