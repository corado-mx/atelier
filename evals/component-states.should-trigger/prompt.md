---
description: 'Should load component-states: reviewing which states a new component stories file covers.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

I added a `NotificationBell` component to our React app and wrote one story for it. Is this enough for review, and if not, what stories are missing?

```tsx
type NotificationBellProps = {
  unread: number;
  items: Notification[];
  loading?: boolean;
  onOpen: () => void;
};

export function NotificationBell({ unread, items, loading, onOpen }: NotificationBellProps) {
  /* renders a bell button with a badge, and a popover listing the items */
}
```

```tsx
export default { component: NotificationBell };
export const Basic = { args: { unread: 3, items: sampleItems } };
```
