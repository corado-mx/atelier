// Splits a program's arguments into its options and the rest, the way most CLIs read them.

import type { Word } from './parse.ts';

/** Which options of a program take a value. */
export interface OptionSpec {
  /** Short option letters that take a value, such as `C` for `git -C <dir>`. */
  readonly short: string;
  /** Long options that take a value as the next word, such as `--repo`. */
  readonly long: readonly string[];
}

/** One option as written, with its value when it has one. */
interface Option {
  /** The option name, such as `-f`, `--force` or `-C`. Short clusters are split. */
  readonly name: string;
  /** The value, attached or in the next word. */
  readonly value: Word | undefined;
}

/** A program's arguments split into options and operands. */
export interface SplitArgs {
  /** Options in order. */
  readonly options: readonly Option[];
  /** Operands, in order, with options between them removed. */
  readonly operands: readonly Word[];
}

/**
 * Builds a word for an option value that was attached to its option.
 * @param from The word that held both.
 * @param value The value text.
 * @returns The value as a word.
 */
function attached(from: Word, value: string): Word {
  return { value, raw: value, dynamic: from.dynamic, variables: from.variables };
}

/**
 * Splits arguments into options and operands. Options may come between operands, as git and gh
 * allow; `--` ends the options.
 * @param args Arguments after the program or subcommand name.
 * @param spec Which options take a value.
 * @returns The options and operands.
 */
export function splitArgs(args: readonly Word[], spec: OptionSpec): SplitArgs {
  const options: Option[] = [];
  const operands: Word[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const word = args[i];
    if (word === undefined) break;
    const text = word.value;
    if (text === '--') {
      operands.push(...args.slice(i + 1));
      break;
    }
    if (text.startsWith('--')) {
      const eq = text.indexOf('=');
      if (eq !== -1) {
        options.push({ name: text.slice(0, eq), value: attached(word, text.slice(eq + 1)) });
      } else if (spec.long.includes(text)) {
        options.push({ name: text, value: args[i + 1] });
        i += 1;
      } else {
        options.push({ name: text, value: undefined });
      }
    } else if (text.startsWith('-') && text.length > 1) {
      for (let j = 1; j < text.length; j += 1) {
        const letter = text[j] ?? '';
        if (!spec.short.includes(letter)) {
          options.push({ name: `-${letter}`, value: undefined });
          continue;
        }
        if (j < text.length - 1) {
          options.push({ name: `-${letter}`, value: attached(word, text.slice(j + 1)) });
        } else {
          options.push({ name: `-${letter}`, value: args[i + 1] });
          i += 1;
        }
        break;
      }
    } else {
      operands.push(word);
    }
  }
  return { options, operands };
}

/**
 * Skips a wrapper's leading options and returns the words after them, where its command starts.
 * Unlike {@link splitArgs}, the first operand ends the options.
 * @param args Arguments after the wrapper name.
 * @param spec Which options take a value.
 * @returns The words from the first operand on.
 */
export function afterOptions(args: readonly Word[], spec: OptionSpec): readonly Word[] {
  let i = 0;
  while (i < args.length) {
    const text = args[i]?.value ?? '';
    if (text === '--') return args.slice(i + 1);
    if (!text.startsWith('-') || text === '-') return args.slice(i);
    if (text.startsWith('--')) {
      i += !text.includes('=') && spec.long.includes(text) ? 2 : 1;
      continue;
    }
    // Option letters are ASCII, so code units are letters.
    const letters = text.slice(1);
    let at = -1;
    for (let j = 0; j < letters.length && at === -1; j += 1) {
      if (spec.short.includes(letters.charAt(j))) at = j;
    }
    i += at !== -1 && at === letters.length - 1 ? 2 : 1;
  }
  return [];
}

/**
 * Tells whether any option has one of the given names.
 * @param split Split arguments.
 * @param names Option names, such as `-f` and `--force`.
 * @returns True when one is present.
 */
export function hasOption(split: SplitArgs, ...names: readonly string[]): boolean {
  return split.options.some((option) => names.includes(option.name));
}

/**
 * Reads the value of the last option with one of the given names.
 * @param split Split arguments.
 * @param names Option names.
 * @returns The value, or undefined when the option is absent or has none.
 */
export function optionValue(split: SplitArgs, ...names: readonly string[]): Word | undefined {
  return split.options.findLast((option) => names.includes(option.name))?.value;
}
