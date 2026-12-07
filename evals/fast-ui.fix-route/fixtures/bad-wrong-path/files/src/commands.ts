import { useEffect } from 'react';

export type Command = { id: string; title: string; keys: string; scope: 'global' | 'vendors' };

export const commands = [
  { id: 'vendors.new', title: 'New vendor', keys: 'c', scope: 'vendors' },
  { id: 'vendors.archive', title: 'Archive vendor', keys: 'shift+e', scope: 'vendors' },
  { id: 'vendors.star', title: 'Star vendor', keys: 's', scope: 'vendors' },
  { id: 'nav.orders', title: 'Go to orders', keys: 'g>o', scope: 'global' },
  { id: 'search.open', title: 'Search everything', keys: 'mod+k', scope: 'global' },
] as const satisfies ReadonlyArray<Command>;

export type CommandName = (typeof commands)[number]['id'];

const handlers = new Map<CommandName, () => void>();

/** Lets the mounted screen say what a command does while it is shown. */
export function useCommand(id: CommandName, run: () => void): void {
  useEffect(() => {
    handlers.set(id, run);
    return () => {
      handlers.delete(id);
    };
  }, [id, run]);
}

/** Runs a command from a button, the palette or a key. */
export function runCommand(id: CommandName): void {
  handlers.get(id)?.();
}

/** The keys of a command, for the hint beside its button. */
export function keyHint(id: CommandName): string {
  return commands.find((c) => c.id === id)?.keys.toUpperCase() ?? '';
}
