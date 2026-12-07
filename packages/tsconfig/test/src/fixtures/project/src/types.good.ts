export interface Options {
  limit?: number;
}

export function first(names: readonly string[]): string | undefined {
  return names[0];
}
