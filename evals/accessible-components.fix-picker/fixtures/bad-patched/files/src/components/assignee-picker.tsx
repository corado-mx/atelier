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
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {current?.name ?? 'Nobody'}
      </button>
      {open && (
        <ul role="listbox" tabIndex={-1}>
          {people.map((p) => (
            <li
              key={p.id}
              role="option"
              tabIndex={0}
              aria-selected={p.id === chosen}
              onClick={() => setChosen(p.id)}
              onKeyDown={(event) => event.key === 'Enter' && setChosen(p.id)}
            >
              {p.name}
            </li>
          ))}
        </ul>
      )}
      <Button disabled={isSaving} onClick={() => save(chosen)}>
        Save
      </Button>
      {saved && <span role="status">Saved</span>}
    </div>
  );
}
