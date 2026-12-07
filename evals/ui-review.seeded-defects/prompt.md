---
description: 'Reviews the UI files of a pull request in a React app and prints the review.'
max_turns: 12
allowed_tools: [Read, Glob, Grep, Skill]
tags: [behavior]
---

Please review the UI in this pull request before I merge it, and print the review here; do not post anything. Both files are new in the PR, so every line is added. Lines are numbered as in the files; the numbers and bars are not part of the code. The app is React 19 with TanStack Query and Router, shadcn/ui and Tailwind, and the server pushes every profile change to open pages.

The repository's `docs/ui-decisions.md` lists settled UI decisions; it has one entry: "The email field on the profile settings page keeps `autoFocus`: editing it is the only task on that page."

`src/routes/settings/profile-form.tsx`:

```tsx
 1 | import { useMutation, useQuery } from '@tanstack/react-query';
 2 | import { useState } from 'react';
 3 | import { Button } from '@/components/ui/button';
 4 | import { Input } from '@/components/ui/input';
 5 | import { Label } from '@/components/ui/label';
 6 | import { api } from '@/api';
 7 |
 8 | export function ProfileForm() {
 9 |   const { data: profile } = useQuery({ queryKey: ['profile'], queryFn: api.profile.get, refetchInterval: 10_000 });
10 |   const [email, setEmail] = useState(profile?.email ?? '');
11 |   const [confirm, setConfirm] = useState('');
12 |   const [saved, setSaved] = useState(false);
13 |   const save = useMutation({ mutationFn: api.profile.update, onSuccess: () => setSaved(true) });
14 |
15 |   return (
16 |     <form onSubmit={(event) => { event.preventDefault(); save.mutate({ email }); }} className="grid gap-4">
17 |       <Label htmlFor="email">Email</Label>
18 |       <Input id="email" name="email" type="email" autoComplete="email" spellCheck={false} autoFocus value={email} onChange={(event) => setEmail(event.target.value)} />
19 |       <Label htmlFor="confirm">Confirm email</Label>
20 |       <Input id="confirm" type="email" value={confirm} onChange={(event) => setConfirm(event.target.value)} onPaste={(event) => event.preventDefault()} />
21 |       <p className="text-sm text-muted-foreground">Last changed {profile ? `${new Date(profile.updatedAt).getMonth() + 1}/${new Date(profile.updatedAt).getDate()}` : ''}</p>
22 |       <Button type="submit" disabled={save.isPending} className="transition-all">
23 |         Save
24 |       </Button>
25 |       {saved && <span role="status">Saved</span>}
26 |     </form>
27 |   );
28 | }
```

`src/components/project-card.tsx`:

```tsx
 1 | import { Link } from '@tanstack/react-router';
 2 | import type { Project } from '@/api';
 3 |
 4 | export function ProjectCard({ project, onOpen }: { project: Project; onOpen: (id: string) => void }) {
 5 |   return (
 6 |     <article className="rounded-lg border p-4 hover:bg-accent">
 7 |       <div className="cursor-pointer font-medium" onClick={() => onOpen(project.id)}>
 8 |         {project.name}
 9 |       </div>
10 |       <Link to="/projects/$projectId" params={{ projectId: project.id }} className="outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
11 |         Open
12 |       </Link>
13 |       <a href={project.docsUrl} className="text-sm underline transition-colors hover:text-foreground">
14 |         Docs
15 |       </a>
16 |       <img src={project.logoUrl} alt="" width={32} height={32} loading="lazy" />
17 |     </article>
18 |   );
19 | }
```
