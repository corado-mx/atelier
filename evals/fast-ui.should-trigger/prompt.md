---
description: 'Should load fast-ui: a React screen that spins on every visit and polls for changes.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

Our timesheets screen feels sluggish. Every time I open it there is a spinner for about a second, and when a teammate approves a timesheet it takes up to 30 seconds to show up. This is the route:

```tsx
export const Route = createFileRoute('/timesheets')({
  component: TimesheetsPage,
});

function TimesheetsPage() {
  const { data, isLoading } = useQuery({
    queryKey: ['timesheets'],
    queryFn: api.timesheets.list,
    refetchInterval: 30_000,
  });
  if (isLoading) return <Spinner />;
  return <TimesheetTable rows={data} />;
}
```

What should I change so it feels instant?
