---
description: 'Fixes an assignee picker in a React app that keyboard and screen reader users cannot use.'
max_turns: 14
# Shell only to run the skill's own checker; the run grants it with
# --allow-tools 'Bash(node *check-a11y.mjs*)'.
allowed_tools: [Read, Glob, Grep, Skill, Write, 'Bash(node *check-a11y.mjs*)']
tags: [behavior]
---

Support tickets about the issue tracker we build: a keyboard user cannot open the assignee list or choose anyone, after pressing Save the next Tab starts over at the page header, and a screen reader user gets no word that the change was saved, so they press Save again.

Facts: React 19, TypeScript, Tailwind, shadcn/ui on its default Base UI base. `src/components/ui/` holds the shadcn components `button.tsx`, `dropdown-menu.tsx`, `input.tsx`, `label.tsx` and `select.tsx`, unchanged from the registry. Saving goes through `useSaveAssignee()`, which returns `{ save, isSaving, saved }`. Nothing is installed here, so do not try to run the app.

Fix `src/components/assignee-picker.tsx` and write it back to its path:

```tsx
import { useState } from 'react';
import { Button } from './ui/button';
import { useSaveAssignee } from '../issues/use-save-assignee';
import type { Person } from '../people';

type AssigneePickerProps = {
  issueId: string;
  people: readonly Person[];
  assigneeId: string | null;
};

export function AssigneePicker({ issueId, people, assigneeId }: AssigneePickerProps) {
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState(assigneeId);
  const { save, isSaving, saved } = useSaveAssignee(issueId);
  const current = people.find((p) => p.id === chosen);

  return (
    <div className="flex items-center gap-2">
      <span className="text-sm text-muted-foreground">Assignee</span>
      <div className="relative">
        <div className="rounded border px-2 py-1" onClick={() => setOpen(!open)}>
          {current?.name ?? 'Nobody'}
        </div>
        {open && (
          <div role="listbox" className="absolute z-10 mt-1 rounded border bg-popover">
            {people.map((p) => (
              <div
                key={p.id}
                role="option"
                aria-selected={p.id === chosen}
                className="px-2 py-1 hover:bg-accent"
                onClick={() => {
                  setChosen(p.id);
                  setOpen(false);
                }}
              >
                {p.name}
              </div>
            ))}
          </div>
        )}
      </div>
      <Button disabled={isSaving} onClick={() => save(chosen)}>
        {isSaving ? 'Saving…' : 'Save'}
      </Button>
      {saved && <span role="status">Saved</span>}
    </div>
  );
}
```
