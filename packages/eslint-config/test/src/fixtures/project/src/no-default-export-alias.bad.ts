/**
 * Turns "90" into seconds.
 * @param text Duration text.
 * @returns Seconds.
 */
function parseDuration(text: string): number {
  return Number(text);
}

export { parseDuration as default };
