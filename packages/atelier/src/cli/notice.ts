// The one shape for refusals and warnings, shared by every layer.

/** A refusal or a warning, with a stable code. */
export interface Notice {
  /** Stable code, such as `usage` or `kit-file-edited`. */
  readonly code: string;
  /** One line for people. */
  readonly message: string;
}

/**
 * Makes text safe to print to a terminal: every control character, new lines included, is shown as
 * a `\uXXXX` escape. A file name with `ESC[2K` or `\r` could otherwise rewrite the line it is on,
 * so a failing check could look like a passing one. JSON output needs no help: it escapes them.
 * @param text Any text, such as a path from the repository.
 * @returns The text with control characters escaped.
 */
export function printable(text: string): string {
  let out = '';
  for (const char of text) {
    const code = char.charCodeAt(0);
    out += code < 0x20 || code === 0x7f ? `\\u${code.toString(16).padStart(4, '0')}` : char;
  }
  return out;
}
