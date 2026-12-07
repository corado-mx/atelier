---
description: 'Fixes a slow vendors screen in a React app: a spinner on every visit, a list that reloads on a timer, a star that stays after a failed save, and one action missing from the keyboard.'
max_turns: 16
# Shell only to run the skill's own checker; the run grants it with
# --allow-tools 'Bash(node *check-fast-ui.mjs*)'.
allowed_tools: [Read, Glob, Grep, Skill, Write, 'Bash(node *check-fast-ui.mjs*)']
tags: [behavior]
---

Users of our procurement app say the vendors screen feels slow next to the rest of the app. Every time they come back to it they see a spinner, the list reloads every 15 seconds, and starring a vendor sometimes shows a star that was never saved. Also, every other action in the app can be run from the keyboard and from the ⌘K palette, but starring a vendor cannot.

Facts about the app: React 19, TanStack Query 5.108, TanStack Router 1.170 with the query client in the router context, react-hotkeys-hook 5. The server pushes every vendor change to open pages, and `src/live.ts` already applies those events to the query cache. `src/command-hotkeys.tsx` binds the keys of every entry in `src/commands.ts`, and the palette lists every entry.

Fix the two files below and write each one back to its path. Nothing is installed here, so do not try to run the app or its tests.

`src/routes/vendors.tsx`:

```tsx
import { createFileRoute } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Spinner } from '../components/spinner';
import { Button } from '../components/ui/button';
import { api, type Vendor } from '../api';
import { vendorKeys, vendorListQuery } from '../queries/vendors';

export const Route = createFileRoute('/vendors')({
  loader: ({ context: { queryClient } }) => queryClient.ensureQueryData(vendorListQuery()),
  pendingComponent: () => <Spinner label="Loading vendors" />,
  component: VendorsPage,
});

function VendorsPage() {
  const client = useQueryClient();
  const { data: vendors = [], isLoading } = useQuery({
    ...vendorListQuery(),
    refetchInterval: 15_000,
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [regions, setRegions] = useState<string[]>([]);

  useEffect(() => {
    fetch('/api/regions')
      .then((response) => response.json())
      .then(setRegions);
  }, []);

  const star = useMutation({
    mutationFn: (vendor: Vendor) => api.vendors.update(vendor.id, { starred: !vendor.starred }),
    onMutate: async (vendor) => {
      await client.cancelQueries({ queryKey: vendorKeys.list() });
      client.setQueryData<Vendor[]>(vendorKeys.list(), (old) =>
        old?.map((v) => (v.id === vendor.id ? { ...v, starred: !v.starred } : v)),
      );
    },
    onSettled: () => client.invalidateQueries({ queryKey: vendorKeys.list() }),
  });

  if (isLoading) return <Spinner label="Loading vendors" />;
  const selected = vendors.find((v) => v.id === selectedId);
  return (
    <section>
      <h1>Vendors in {regions.length} regions</h1>
      <ul>
        {vendors.map((vendor) => (
          <li key={vendor.id} tabIndex={0} onFocus={() => setSelectedId(vendor.id)}>
            {vendor.starred ? '★ ' : ''}
            {vendor.name}
          </li>
        ))}
      </ul>
      {selected && <Button onClick={() => star.mutate(selected)}>Star vendor</Button>}
    </section>
  );
}
```

`src/commands.ts`:

```ts
import { useEffect } from 'react';

export type Command = { id: string; title: string; keys: string; scope: 'global' | 'vendors' };

export const commands = [
  { id: 'vendors.new', title: 'New vendor', keys: 'c', scope: 'vendors' },
  { id: 'vendors.archive', title: 'Archive vendor', keys: 'shift+e', scope: 'vendors' },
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
```
