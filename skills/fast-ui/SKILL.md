---
name: fast-ui
description: 'Makes a React app feel instant under the corado-mx rules: TanStack Query changes that show at once and roll back on failure, server-sent events instead of polling, route loaders that read the cache through queryClient.query() with intent preload and skeletons, and one typed command registry that feeds the ⌘K palette, the keyboard shortcuts and the key hints. Use when building, reviewing or fixing a screen, route loader, mutation, live update, shortcut or command palette in a TypeScript app, or when a page shows a spinner on navigation, polls, waits for the server before it changes, or has an action with no shortcut. Not for the server side of an event stream, visual design, or writing the UI tests.'
# profiles: app-ts
---

# Fast UI

An app feels fast when the screen changes before the server answers, changes arrive by push,
navigation never waits, and everything works from the keyboard. None of this needs a sync engine:
TanStack Query, TanStack Router, server-sent events (SSE) and one command registry cover it. This
skill belongs to the `app-ts` profile.

## Before writing code

1. Read `package.json` for the installed `@tanstack/react-query`, `@tanstack/react-router` and
   `react-hotkeys-hook` versions, and read the installed docs, not a copy from memory.
2. Lint with the shared preset: `import { reactQuery } from '@corado-mx/eslint-config/react-query'`
   in place of `base`. It fails on `refetchInterval`, on the deprecated loader calls, and on an
   `onMutate` with no `onError` beside it. Add `@tanstack/eslint-plugin-query` and
   `@tanstack/eslint-plugin-router` next to it.
3. Find the command registry (usually `src/commands.ts`). A new action is added there first.

## Rules

| Rule                                                                                                          | Why                                                                        |
| ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Every change is optimistic: `variables` when one place shows it, else the cache pattern below                 | The screen changes before the server answers                               |
| `onMutate` writes the cache; `onError` restores the snapshot and says why in a toast                          | A failed change never stays on screen in silence                           |
| `onSettled` invalidates only when `client.isMutating({ mutationKey }) === 1`, reading the id from `variables` | A refetch would overwrite a newer pending change; `data` is empty on error |
| No `refetchInterval`, no `setInterval` refetch: the server pushes SSE and the client applies them             | Polling costs requests and still shows stale data                          |
| An event with the full row updates the cache only when `row.version` is newer; anything else invalidates      | Events can arrive late or twice; lists, counts and sorts are never patched |
| Loaders call `queryClient.query({ ...options, staleTime: 'static' })`                                         | `ensureQueryData`, `prefetchQuery` and `fetchQuery` are deprecated         |
| Components read with `useSuspenseQuery(options)`; never fetch in `useEffect`                                  | The cache shows at once and refreshes in the background                    |
| Router: `defaultPreload: 'intent'`, `defaultPreloadStaleTime: 0`                                              | Hover or focus on a link loads the next page; Query decides freshness      |
| A pending component is a skeleton of the page, never a spinner                                                | The layout holds still and the wait feels shorter                          |
| Filters and pages keep the old rows while loading: `placeholderData: keepPreviousData`                        | The list does not flash empty                                              |
| Default `staleTime` about 60 s, never `Infinity`                                                              | A broken event stream heals on the next visit                              |
| Every action is a registry command with a palette entry, a shortcut and a key hint                            | One source; no shortcut without a palette entry, no action without a key   |
| Buttons and menu items call `runCommand('<id>')`; hotkeys bind from the registry, never a literal key         | The hint on screen and the key that works cannot drift apart               |
| Shortcuts follow the six keyboard rules in [keyboard.md](references/keyboard.md)                              | Shortcuts add to Tab and arrows; they never take keys from assistive tech  |
| Motion animates only `transform` and `opacity`, 150 ms or less, and stops under `prefers-reduced-motion`      | Layout animation janks; long motion makes a fast app feel slow             |

## Change the screen at once

One place shows the change: render the pending item from `mutation.variables` while `isPending`.
On failure it disappears, `variables` stays for a Retry button, and there is nothing to roll back.
Several places must agree: write the cache.

```ts
export function useUpdateIssue() {
  return useMutation({
    mutationKey: ['issues'],
    mutationFn: api.issues.update,
    onMutate: async (patch, { client }) => {
      const key = issueKeys.detail(patch.id);
      await client.cancelQueries({ queryKey: key });
      const previous = client.getQueryData<Issue>(key);
      client.setQueryData<Issue>(key, (old) => old && { ...old, ...patch });
      return { previous };
    },
    onError: (_error, patch, result, { client }) => {
      client.setQueryData(issueKeys.detail(patch.id), result?.previous);
      toast.error('Could not save. Change undone.');
    },
    onSettled: (_data, _error, patch, _result, { client }) =>
      client.isMutating({ mutationKey: ['issues'] }) === 1 &&
      client.invalidateQueries({ queryKey: issueKeys.detail(patch.id) }),
  });
}
```

Changes to one record that must land in order share a `scope: { id }` built from the record's id. Undo is an
"Undo" action in the toast that sends the reverse change, not a confirm dialog before it.

## Push, never poll

One `EventSource` per app applies every change event to the cache. The event shape, the version
rule, replay with `Last-Event-ID`, `reset`, reconnecting after a refused connection, the heartbeat
and cookie auth are in [sse.md](references/sse.md). Read it before writing or changing the stream.

## Navigation never waits

```ts
export const Route = createFileRoute('/projects/$projectId')({
  loader: ({ context: { queryClient }, params }) =>
    queryClient.query({ ...projectQuery(params.projectId), staleTime: 'static' }),
  pendingComponent: ProjectSkeleton,
  component: ProjectPage,
});

function ProjectPage() {
  const { data } = useSuspenseQuery(projectQuery(Route.useParams().projectId));
  return <ProjectView project={data} />;
}
```

Router examples online still call `ensureQueryData`; do not copy them. A pending component shows
only after `pendingMs` (1 s by default), so most navigations show cached data with no placeholder.

## Keyboard first

One typed registry feeds three things: the ⌘K palette (shadcn's `command` component), the shortcuts
(`react-hotkeys-hook`), and the hints on screen (shadcn's `kbd`, plus `aria-keyshortcuts` on the
control). The registry shape, the palette, the binding component, the six rules and the registry
test are in [keyboard.md](references/keyboard.md).

```tsx
<Button onClick={() => runCommand('issue.assignToMe', { issueId })} aria-keyshortcuts="I">
  Assign to me <Kbd>{keyHint('issue.assignToMe')}</Kbd>
</Button>
```

## Check

Run each from the app folder; each must exit 0 with no warning:

```sh
pnpm lint                                              # with the react-query preset
node <this-skill-folder>/scripts/check-fast-ui.mjs src --json
pnpm test                                              # the registry test and the palette test
```

`check-fast-ui.mjs` exits 1 and names the rule for:

- polling: a `refetchInterval` value that is not `false` (a condition fails when a branch is a
  number), or a `setInterval` that refetches, invalidates or fetches;
- loading: a call to `ensureQueryData`, `prefetchQuery` or `fetchQuery`, or `fetch` or `axios`
  inside a `useEffect`;
- rollback: an object with `onMutate` and no `onError` written beside it;
- pending: a route `pendingComponent` (written out or as a shorthand) whose name or markup is not a
  skeleton; it must contain `Skeleton`;
- keys: `useHotkeys` called with a literal key, or an `onClick` or `onSelect` that does not call
  `runCommand` with a registered id;
- the registry: no registry, or several `commands.ts` files with no `--registry`; a command with
  no `keys`; a duplicate id; a key two commands bind where both scopes are active; a reserved key
  from rules 2 and 6 of the keyboard rules. `keys` may be a string or an array of strings.

Types, strings, comments, destructuring and shadcn's own `components/ui/` files are skipped, and so
are test and story files. A handler that is not an action (closing a popover, typing in a field) is
allowed with a `// fast-ui: not-an-action <reason>` comment on its line or the line above; a
component that passes its own `on…` prop through (`onClick={onArchive}`) is allowed too, and so is a
command id built from a template.

It does not catch: an `onError` that restores the wrong key or no key, an event handler that skips
the version check, polling built from a helper it cannot see into or a `refetchInterval` read from a
variable condition with no number in it, a fetch hidden behind a custom hook, a spinner drawn inside
a component named `*Skeleton`, a pending component imported from another file (it fails it, since
it cannot read it), or a shortcut that breaks the six rules in a way text cannot show (focus not
returned, single-letter keys with no off switch). Review covers those, and the push and rollback
tests from the UI testing rules prove them at runtime.
