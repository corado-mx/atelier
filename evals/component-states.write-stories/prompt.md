---
description: 'Writes the Storybook stories file for a new guest row in a hotel front-desk app before it goes to review.'
max_turns: 12
# Shell only to run the skill's own checker; the run grants it with
# --allow-tools 'Bash(node *check-states.mjs*)'.
allowed_tools: [Read, Glob, Grep, Skill, Write, 'Bash(node *check-states.mjs*)']
tags: [behavior]
---

I built a `GuestRow` component for our hotel front-desk app and it needs its Storybook stories before I open the pull request. Write `src/components/guest-row.stories.tsx`.

We use Storybook 11 with CSF objects (`Meta` and `StoryObj` from `@storybook/react-vite`), `storybook/test` for interactions, and the toolbar switches between our light and dark themes. The desk staff work in English and Arabic. A builder `aGuest(overrides?)` in `src/desk/guest.fixtures.ts` returns a valid `Guest`. Nothing is installed here, so do not try to run Storybook.

`src/components/guest-row.tsx`:

```tsx
import type { Guest, RoomNumber } from '../desk/guest';
import { Button } from './ui/button';

type GuestRowProps = {
  guest: Guest;
  displayName: string;
  rooms: readonly RoomNumber[];
  tone: 'neutral' | 'vip' | 'blocked';
  dir?: 'ltr' | 'rtl';
  isPending?: boolean;
  errorMessage?: string;
  disabled?: boolean;
  onCheckIn: (guestId: string) => void;
};

export function GuestRow({
  guest,
  displayName,
  rooms,
  tone,
  dir = 'ltr',
  isPending = false,
  errorMessage,
  disabled = false,
  onCheckIn,
}: GuestRowProps) {
  if (isPending) return <li className="guest-row animate-pulse" aria-busy="true" />;
  return (
    <li className="guest-row" data-tone={tone} dir={dir}>
      <span className="truncate">{displayName}</span>
      {rooms.length === 0 ? (
        <span className="text-muted">No room assigned yet</span>
      ) : (
        <span>{rooms.join(', ')}</span>
      )}
      {errorMessage && <p role="alert">{errorMessage}</p>}
      <Button disabled={disabled || tone === 'blocked'} onClick={() => onCheckIn(guest.id)}>
        Check in
      </Button>
    </li>
  );
}
```
