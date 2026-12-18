// Splits a POSIX shell command line into simple commands. It reads text the way a shell would
// split it, but runs nothing and expands nothing: `$HOME` stays `$HOME`. Commands inside `$( )`,
// backticks, `<( )` and unquoted here-documents are returned too, after the command that holds them.

/** One word of a command after quote removal. */
export interface Word {
  /** The text after quote removal. Expansions stay as written, such as `$HOME`. */
  readonly value: string;
  /** The word exactly as written. */
  readonly raw: string;
  /** True when the shell fills in part of the word at run time. */
  readonly dynamic: boolean;
  /** Names of the variables the shell expands in this word. */
  readonly variables: readonly string[];
}

/** One redirection, such as `> out.txt` or `2>&1`. */
export interface Redirect {
  /** The operator without its file descriptor, such as `>`, `>>` or `<<`. */
  readonly op: string;
  /** The word after the operator, when there is one. */
  readonly target: Word | undefined;
}

/** One simple command: words, redirections and the here-document it reads, if any. */
export interface SimpleCommand {
  /** Words in order, the program name first. */
  readonly words: readonly Word[];
  /** Redirections in order. */
  readonly redirects: readonly Redirect[];
  /** Body of the last here-document fed to the command. */
  readonly heredoc: string | undefined;
  /** True when that body expands variables or substitutions, so its text is not final. */
  readonly heredocDynamic: boolean;
  /** True when the command reads a pipe. */
  readonly piped: boolean;
}

/** Thrown when a command line cannot be split, such as an unclosed quote. */
export class ShellSyntaxError extends Error {
  /** The error's name, for messages. */
  override readonly name = 'ShellSyntaxError';
}

/** Commands parsed from substitutions deeper than this are refused. */
export const MAX_DEPTH = 8;

/** `case` as a command word: at the start, or after an operator, a group or a keyword. */
const CASE_COMMAND = /(?:^|[;&|(\n{!]|\b(?:then|do|else|if|elif|while|until)\b)\s*case\s/;

/** Redirection operators, longest first so `>>` wins over `>`. */
const REDIRECT_OPS = ['&>>', '<<<', '<<-', '&>', '>>', '>|', '<<', '<>', '<&', '>&', '<', '>'];

/** Operators that end a simple command, longest first. */
const CONTROL_OPS = [';;&', ';;', ';&', '&&', '||', '|&', ';', '&', '|', '(', ')', '\n'];

/** Characters that end an unquoted word. */
const WORD_END = new Set([' ', '\t', '\n', ';', '&', '|', '(', ')', '<', '>']);

/** A command while it is being read. */
interface Builder {
  /** Words read so far. */
  words: Word[];
  /** Redirections read so far. */
  redirects: Redirect[];
  /** Here-document body, filled in after the line ends. */
  heredoc: string | undefined;
  /** True when the body expands variables or substitutions. */
  heredocDynamic: boolean;
  /** True when the command reads a pipe. */
  piped: boolean;
}

/** A here-document whose body comes after the current line. */
interface PendingHeredoc {
  /** The delimiter line. */
  readonly delimiter: string;
  /** True when the delimiter was quoted, so the body is not expanded. */
  readonly literal: boolean;
  /** True for `<<-`, which strips leading tabs. */
  readonly stripTabs: boolean;
  /** The command that reads the body. */
  readonly owner: Builder;
}

/** A word and where reading stopped. */
interface ReadWord {
  /** The word read. */
  readonly word: Word;
  /** Index just after the word. */
  readonly end: number;
}

/**
 * Splits a command line into simple commands, including those inside substitutions.
 * @param source The command line.
 * @param depth How deep in substitutions this text is; callers start at 0.
 * @returns The commands in reading order, each substitution's commands after their holder.
 * @throws {ShellSyntaxError} When a quote or substitution is not closed, or nesting is too deep.
 */
export function parseShell(source: string, depth = 0): SimpleCommand[] {
  if (depth > MAX_DEPTH) throw new ShellSyntaxError('the command nests substitutions too deeply');
  const parser = new Parser(source, depth);
  return parser.parse();
}

/** Reads one command line. One instance per call to {@link parseShell}. */
class Parser {
  /** Commands finished so far. */
  private readonly done: Builder[] = [];

  /** Commands found inside substitutions. */
  private readonly nested: SimpleCommand[] = [];

  /** Here-documents waiting for the end of the line. */
  private readonly pending: PendingHeredoc[] = [];

  /** The command being read. */
  private current: Builder = newBuilder(false);

  /** Read position. */
  private index = 0;

  /** The command line. */
  private readonly source: string;

  /** Substitution depth of this text. */
  private readonly depth: number;

  /**
   * Creates a parser for one command line.
   * @param source The command line.
   * @param depth Substitution depth of this text.
   */
  constructor(source: string, depth: number) {
    this.source = source;
    this.depth = depth;
  }

  /**
   * Reads the whole line.
   * @returns The commands found.
   */
  parse(): SimpleCommand[] {
    const src = this.source;
    while (this.index < src.length) {
      const ch = src[this.index] ?? '';
      if (ch === ' ' || ch === '\t') {
        this.index += 1;
      } else if (ch === '\\' && src[this.index + 1] === '\n') {
        this.index += 2;
      } else if (ch === '#') {
        while (this.index < src.length && src[this.index] !== '\n') this.index += 1;
      } else if ((ch === '<' || ch === '>') && src[this.index + 1] === '(') {
        this.readProcessSubstitution();
      } else if (this.readRedirect()) {
        // handled
      } else if (this.readControl()) {
        // handled
      } else {
        const read = this.readWord(this.index);
        this.current.words.push(read.word);
        this.index = read.end;
      }
    }
    this.endCommand(false);
    this.readHeredocBodies();
    return [...this.done.map(freeze), ...this.nested];
  }

  /** Reads `<( )` or `>( )` and keeps its commands. */
  private readProcessSubstitution(): void {
    const close = findClose(this.source, this.index + 2);
    const inner = this.source.slice(this.index + 2, close);
    this.nested.push(...parseShell(inner, this.depth + 1));
    const raw = this.source.slice(this.index, close + 1);
    this.current.words.push({ value: raw, raw, dynamic: true, variables: [] });
    this.index = close + 1;
  }

  /**
   * Reads a redirection at the read position, with an optional file descriptor in front.
   * @returns True when one was read.
   */
  private readRedirect(): boolean {
    const src = this.source;
    let at = this.index;
    while (at < src.length && /\d/.test(src[at] ?? '')) at += 1;
    const op = REDIRECT_OPS.find((candidate) => src.startsWith(candidate, at));
    if (op === undefined) return false;
    if ((op === '&>' || op === '&>>') && at !== this.index) return false;
    this.index = at + op.length;
    while (src[this.index] === ' ' || src[this.index] === '\t') this.index += 1;
    let target: Word | undefined;
    if (this.index < src.length && !WORD_END.has(src[this.index] ?? '')) {
      const read = this.readWord(this.index);
      target = read.word;
      this.index = read.end;
    }
    this.current.redirects.push({ op, target });
    if (op === '<<<' && target !== undefined) {
      this.current.heredoc = target.value;
      this.current.heredocDynamic = target.dynamic;
    }
    if ((op === '<<' || op === '<<-') && target !== undefined) {
      this.pending.push({
        delimiter: target.value,
        literal: target.raw !== target.value || /['"\\]/.test(target.raw),
        stripTabs: op === '<<-',
        owner: this.current,
      });
    }
    return true;
  }

  /**
   * Reads an operator that ends the current command.
   * @returns True when one was read.
   */
  private readControl(): boolean {
    const op = CONTROL_OPS.find((candidate) => this.source.startsWith(candidate, this.index));
    if (op === undefined) return false;
    this.index += op.length;
    this.endCommand(op === '|' || op === '|&');
    if (op === '\n') this.readHeredocBodies();
    return true;
  }

  /**
   * Finishes the current command and starts the next.
   * @param piped True when the next command reads a pipe.
   */
  private endCommand(piped: boolean): void {
    const cmd = this.current;
    if (cmd.words.length > 0 || cmd.redirects.length > 0) this.done.push(cmd);
    this.current = newBuilder(piped);
  }

  /** Reads the bodies of here-documents opened on the line that just ended. */
  private readHeredocBodies(): void {
    while (this.pending.length > 0) {
      const doc = this.pending.shift();
      if (doc === undefined) break;
      const lines: string[] = [];
      while (this.index < this.source.length) {
        const end = this.source.indexOf('\n', this.index);
        const stop = end === -1 ? this.source.length : end;
        let line = this.source.slice(this.index, stop);
        this.index = end === -1 ? stop : stop + 1;
        if (doc.stripTabs) line = line.replace(/^\t+/, '');
        if (line === doc.delimiter) break;
        lines.push(line);
      }
      const body = lines.join('\n');
      doc.owner.heredoc = body;
      doc.owner.heredocDynamic = !doc.literal && /[$`]/.test(body);
      if (!doc.literal) this.nested.push(...substitutionsIn(body, this.depth));
    }
  }

  /**
   * Reads one word starting at an index.
   * @param start Index of the word's first character.
   * @returns The word and the index after it.
   */
  private readWord(start: number): ReadWord {
    const src = this.source;
    let value = '';
    let dynamic = false;
    const variables: string[] = [];
    let i = start;
    while (i < src.length) {
      const ch = src[i] ?? '';
      if (WORD_END.has(ch)) break;
      if (ch === '\\') {
        if (src[i + 1] !== '\n') value += src[i + 1] ?? '';
        i += 2;
      } else if (ch === "'") {
        const close = src.indexOf("'", i + 1);
        if (close === -1) throw new ShellSyntaxError('a single quote is not closed');
        value += src.slice(i + 1, close);
        i = close + 1;
      } else if (ch === '$' && src[i + 1] === "'") {
        const read = readAnsiC(src, i + 2);
        value += read.text;
        i = read.end;
      } else if (ch === '"') {
        const read = this.readDoubleQuoted(i + 1);
        value += read.text;
        dynamic ||= read.dynamic;
        variables.push(...read.variables);
        i = read.end;
      } else if (ch === '$' || ch === '`') {
        const read = this.readExpansion(i);
        value += src.slice(i, read.end);
        dynamic = true;
        if (read.variable !== undefined) variables.push(read.variable);
        i = read.end;
      } else {
        value += ch;
        i += 1;
      }
    }
    return { word: { value, raw: src.slice(start, i), dynamic, variables }, end: i };
  }

  /**
   * Reads a double-quoted string after its opening quote.
   * @param start Index after the opening quote.
   * @returns The text, whether it expands, the variables it names and the index after the quote.
   */
  private readDoubleQuoted(start: number): {
    text: string;
    dynamic: boolean;
    variables: string[];
    end: number;
  } {
    const src = this.source;
    let text = '';
    let dynamic = false;
    const variables: string[] = [];
    let i = start;
    while (i < src.length) {
      const ch = src[i] ?? '';
      if (ch === '"') return { text, dynamic, variables, end: i + 1 };
      if (ch === '\\') {
        const next = src[i + 1] ?? '';
        if (next === '\n') {
          i += 2;
          continue;
        }
        text += '$`"\\'.includes(next) ? next : `\\${next}`;
        i += 2;
      } else if ((ch === '$' && /[\w({@*#?$!-]/.test(src[i + 1] ?? '')) || ch === '`') {
        const read = this.readExpansion(i);
        text += src.slice(i, read.end);
        dynamic = true;
        if (read.variable !== undefined) variables.push(read.variable);
        i = read.end;
      } else {
        text += ch;
        i += 1;
      }
    }
    throw new ShellSyntaxError('a double quote is not closed');
  }

  /**
   * Reads one expansion: `$NAME`, `${...}`, `$(...)`, `$((...))` or backticks. Command
   * substitutions are parsed and their commands kept.
   * @param start Index of `$` or the backtick.
   * @returns The index after the expansion, and the variable it names, if any.
   */
  private readExpansion(start: number): { end: number; variable: string | undefined } {
    const src = this.source;
    if (src[start] === '`') {
      let i = start + 1;
      let inner = '';
      while (i < src.length && src[i] !== '`') {
        if (src[i] === '\\' && i + 1 < src.length) {
          inner += src[i + 1] ?? '';
          i += 2;
        } else {
          inner += src[i] ?? '';
          i += 1;
        }
      }
      if (i >= src.length) throw new ShellSyntaxError('a backtick is not closed');
      this.nested.push(...parseShell(inner, this.depth + 1));
      return { end: i + 1, variable: undefined };
    }
    const next = src[start + 1] ?? '';
    if (next === '(' && src[start + 2] === '(') {
      const close = findClose(src, start + 2);
      return { end: close + 1, variable: undefined };
    }
    if (next === '(') {
      const close = findClose(src, start + 2);
      const inner = src.slice(start + 2, close);
      if (CASE_COMMAND.test(inner.replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, '""'))) {
        throw new ShellSyntaxError('a case statement inside $( ) cannot be read reliably');
      }
      this.nested.push(...parseShell(inner, this.depth + 1));
      return { end: close + 1, variable: undefined };
    }
    if (next === '{') {
      const close = findClose(src, start + 2, '{', '}');
      this.nested.push(...substitutionsIn(src.slice(start + 2, close), this.depth));
      const name = /^[#!]?([A-Za-z_]\w*)/.exec(src.slice(start + 2, close))?.[1];
      return { end: close + 1, variable: name };
    }
    const name = /^[A-Za-z_]\w*/.exec(src.slice(start + 1))?.[0];
    if (name !== undefined) return { end: start + 1 + name.length, variable: name };
    if (/[\d@*#?$!-]/.test(next)) return { end: start + 2, variable: undefined };
    return { end: start + 1, variable: undefined };
  }
}

/**
 * Creates an empty command.
 * @param piped True when it reads a pipe.
 * @returns The new command.
 */
function newBuilder(piped: boolean): Builder {
  return { words: [], redirects: [], heredoc: undefined, heredocDynamic: false, piped };
}

/**
 * Turns a finished command into its read-only form.
 * @param cmd The command.
 * @returns The same data, typed read-only.
 */
function freeze(cmd: Builder): SimpleCommand {
  return {
    words: cmd.words,
    redirects: cmd.redirects,
    heredoc: cmd.heredoc,
    heredocDynamic: cmd.heredocDynamic,
    piped: cmd.piped,
  };
}

/**
 * Finds the bracket that closes an opening one, skipping quoted text and escapes.
 * @param src The text.
 * @param start Index just after the opening bracket.
 * @param open The opening bracket.
 * @param close The closing bracket.
 * @returns Index of the closing bracket.
 * @throws {ShellSyntaxError} When it is not closed.
 */
function findClose(src: string, start: number, open = '(', close = ')'): number {
  let depth = 1;
  let i = start;
  while (i < src.length) {
    const ch = src[i] ?? '';
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === "'") {
      const end = src.indexOf("'", i + 1);
      if (end === -1) break;
      i = end + 1;
      continue;
    }
    if (ch === '"' || ch === '`') {
      i = skipQuoted(src, i + 1, ch);
      continue;
    }
    if (ch === open) depth += 1;
    if (ch === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  throw new ShellSyntaxError(`a "${open}" is not closed`);
}

/**
 * Skips a double-quoted or backtick string.
 * @param src The text.
 * @param start Index after the opening quote.
 * @param quote The quote character.
 * @returns Index after the closing quote.
 * @throws {ShellSyntaxError} When it is not closed.
 */
function skipQuoted(src: string, start: number, quote: string): number {
  let i = start;
  while (i < src.length) {
    if (src[i] === '\\') i += 2;
    else if (src[i] === quote) return i + 1;
    else i += 1;
  }
  throw new ShellSyntaxError(`a ${quote} quote is not closed`);
}

/**
 * Reads `$'...'` text, decoding the common escapes.
 * @param src The text.
 * @param start Index after `$'`.
 * @returns The decoded text and the index after the closing quote.
 * @throws {ShellSyntaxError} When it is not closed.
 */
function readAnsiC(src: string, start: number): { text: string; end: number } {
  const simple: Readonly<Record<string, string>> = { n: '\n', t: '\t', r: '\r', e: '\u001b' };
  let text = '';
  let i = start;
  while (i < src.length) {
    const ch = src[i] ?? '';
    if (ch === "'") return { text, end: i + 1 };
    if (ch !== '\\') {
      text += ch;
      i += 1;
      continue;
    }
    const next = src[i + 1] ?? '';
    const hex = /^x([\da-fA-F]{1,2})/.exec(src.slice(i + 1));
    const octal = /^([0-7]{1,3})/.exec(src.slice(i + 1));
    if (hex?.[1] !== undefined) {
      text += String.fromCharCode(Number.parseInt(hex[1], 16));
      i += 1 + hex[0].length;
    } else if (octal?.[1] !== undefined) {
      text += String.fromCharCode(Number.parseInt(octal[1], 8));
      i += 1 + octal[0].length;
    } else {
      text += simple[next] ?? next;
      i += 2;
    }
  }
  throw new ShellSyntaxError("a $' quote is not closed");
}

/**
 * Finds the commands inside `$( )` and backticks in text that the shell expands, such as an
 * unquoted here-document body.
 * @param text The text.
 * @param depth Substitution depth of the text.
 * @returns The commands found.
 */
function substitutionsIn(text: string, depth: number): SimpleCommand[] {
  const found: SimpleCommand[] = [];
  let i = 0;
  while (i < text.length) {
    if (text[i] === '\\') {
      i += 2;
    } else if (text.startsWith('$((', i)) {
      i = findClose(text, i + 2) + 1;
    } else if (text.startsWith('$(', i)) {
      const close = findClose(text, i + 2);
      found.push(...parseShell(text.slice(i + 2, close), depth + 1));
      i = close + 1;
    } else if (text[i] === '`') {
      const close = skipQuoted(text, i + 1, '`');
      found.push(...parseShell(text.slice(i + 1, close - 1), depth + 1));
      i = close;
    } else {
      i += 1;
    }
  }
  return found;
}
