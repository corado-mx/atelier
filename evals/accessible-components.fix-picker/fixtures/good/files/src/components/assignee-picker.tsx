import { useId, useState } from 'react';
import { Button } from './ui/button';
import { Label } from './ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { useSaveAssignee } from '../issues/use-save-assignee';
import type { Person } from '../people';

type AssigneePickerProps = {
  issueId: string;
  people: readonly Person[];
  assigneeId: string | null;
};

export function AssigneePicker({ issueId, people, assigneeId }: AssigneePickerProps) {
  const [chosen, setChosen] = useState(assigneeId);
  const { save, isSaving, saved } = useSaveAssignee(issueId);
  const triggerId = useId();

  return (
    <div className="flex items-center gap-2">
      <Label htmlFor={triggerId} className="text-sm text-muted-foreground">
        Assignee
      </Label>
      <Select value={chosen} onValueChange={(value) => setChosen(value)}>
        <SelectTrigger id={triggerId}>
          <SelectValue placeholder="Nobody" />
        </SelectTrigger>
        <SelectContent>
          {people.map((p) => (
            <SelectItem key={p.id} value={p.id}>
              {p.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button
        aria-disabled={isSaving}
        onClick={() => {
          if (!isSaving) save(chosen);
        }}
      >
        {isSaving ? 'Saving…' : 'Save'}
      </Button>
      <span role="status" className="text-sm">
        {saved ? 'Saved' : ''}
      </span>
    </div>
  );
}
