# One command registry for the palette, the shortcuts and the hints

Every action in the app is one entry in a typed registry. The ⌘K palette lists the entries, the
shortcuts bind their keys, and buttons and menus show their hint. Nothing else defines a shortcut.

## Why

When the palette, the hotkeys and the hints each keep their own list, they drift: a shortcut works
but the palette cannot find it, or a hint shows a key that does nothing. One list makes the drift
impossible, and a test can prove every action has a key.

## The registry

```ts
// src/commands.ts
export type CommandScope = 'global' | 'issue' | 'list';

export type Command = {
  id: string;
  title: string; // what the palette shows and searches
  keys: string; // react-hotkeys-hook syntax: 'mod+k', 'shift+a', 'g>i' for a sequence
  scope: CommandScope;
  run: (context: CommandContext) => void;
};

export const commands = [
  {
    id: 'palette.open',
    title: 'Open command palette',
    keys: 'mod+k',
    scope: 'global',
    run: openPalette,
  },
  { id: 'nav.inbox', title: 'Go to inbox', keys: 'g>i', scope: 'global', run: goToInbox },
  { id: 'issue.assignToMe', title: 'Assign to me', keys: 'i', scope: 'issue', run: assignToMe },
] as const satisfies readonly Command[];

export type CommandId = (typeof commands)[number]['id'];

export function runCommand(id: CommandId, context: CommandContext = {}): void {
  commandById(id).run(context);
}
```

The shape follows T3 Code's typed keybindings module: an id, a title, keys, a scope and the code
that runs.

## Wire it

- **Palette:** shadcn's `command` component (`CommandDialog`, `CommandInput`, `CommandItem`), one
  item per registry entry in scope, with its `<Kbd>` hint. The palette can also search records
  already in the Query cache (`client.getQueriesData`).
- **Shortcuts:** one small component per entry, so hooks are never called in a loop.

```tsx
function CommandHotkey({ command }: { command: Command }) {
  const singleKeys = useSettings((s) => s.singleKeyShortcuts);
  useHotkeys(command.keys, () => runCommand(command.id), {
    scopes: [command.scope],
    description: command.title,
    enabled: singleKeys || !isSingleKey(command.keys),
    preventDefault: true,
  });
  return null;
}

export function CommandHotkeys() {
  return commands.map((command) => <CommandHotkey key={command.id} command={command} />);
}
```

- **Hints:** `keyHint(id)` renders the keys for the user's platform (⌘ on macOS, Ctrl elsewhere).
  Put it in `<Kbd>` beside the action in menus and tooltips, and set `aria-keyshortcuts` on the
  control.

Wrong: a shortcut bound where it is used, and a button that calls its handler directly.

```tsx
useHotkeys('a', archiveProject);
<Button onClick={archiveProject}>Archive</Button>;
```

Right: the button and the key both go through the registry.

```tsx
<Button onClick={() => runCommand('project.archive', { projectId })} aria-keyshortcuts="Shift+A">
  Archive <Kbd>{keyHint('project.archive')}</Kbd>
</Button>
```

## The six keyboard rules

From the WAI-ARIA Authoring Practices keyboard guidance, WCAG 2.1.4 (Character Key Shortcuts) and
TanStack Hotkeys' defaults guides.

1. Shortcuts add to Tab and arrow-key access; they never replace it. Every action can be reached by
   Tab between widgets and arrows inside a composite widget.
2. Never bind Caps Lock, Insert or Scroll Lock combinations, or Control+Option on macOS: screen
   readers own them. Avoid a modifier plus Tab, Enter, Space or Escape, the Windows key (`meta`) plus one key (write `mod` for Control or Command),
   and the browser's own keys: address bar (`mod+l`), reload (`mod+r`, F5), find (`mod+f`),
   bookmark (`mod+d`), new or closed tab and window (`mod+t`, `mod+w`, `mod+n`).
3. A single-letter shortcut has a setting to turn it off, or works only while focus is inside its
   widget. It never fires while the user types in a field (react-hotkeys-hook ignores form fields by
   default; keep that). Screen readers in browse mode take letter keys; the palette covers them.
4. Show the binding beside the action, in menus and tooltips, with `<Kbd>`, and set
   `aria-keyshortcuts` on the control.
5. The palette returns focus to where it opened. An action keeps focus on its row so a screen reader
   announces the result; after a delete, focus moves to the next row.
6. Leave the text-editing keys (`mod+z`, `mod+a`, `mod+c`, `mod+v`, `mod+x`) to text fields.

## Test the registry

A unit test reads `commands` and fails when:

- two entries share an `id`;
- two entries in one scope share `keys` once `mod` is resolved for each platform;
- an entry has no `keys`, or binds a key from rule 2 or rule 6;
- a single-letter binding ignores the single-key setting.

A component test opens the palette and expects every registry `title` in scope to be listed. The
`ui-testing` skill covers the end-to-end tests: each shortcut runs once through the palette.
