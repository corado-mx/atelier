import { useId, useState, type FormEvent } from 'react';

import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { useInvite } from '../team/use-invite';

const ROLES = ['Viewer', 'Editor', 'Admin'] as const;
type Role = (typeof ROLES)[number];

function isRole(value: unknown): value is Role {
  return ROLES.some((role) => role === value);
}

function validateEmail(email: string): string | null {
  if (email === '') return 'Email is required.';
  if (!email.includes('@')) return 'Email must contain an @.';
  return null;
}

export function InviteForm() {
  const { invite, isPending } = useInvite();
  const emailId = useId();
  const roleId = useId();
  const emailErrorId = `${emailId}-error`;

  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('Viewer');
  const [emailError, setEmailError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isPending) return;

    const trimmed = email.trim();
    const problem = validateEmail(trimmed);
    setSentTo(null);
    setFormError(null);
    setEmailError(problem);
    if (problem) return;

    try {
      const result = await invite({ email: trimmed, role });
      if (result.ok) {
        setEmail('');
        setRole('Viewer');
        setSentTo(trimmed);
      } else {
        setEmailError(result.message);
      }
    } catch {
      setFormError('Something went wrong sending the invite. Please try again.');
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label htmlFor={emailId}>Email</Label>
        <Input
          id={emailId}
          name="email"
          type="email"
          autoComplete="off"
          required
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
            setEmailError(null);
            setSentTo(null);
          }}
          aria-invalid={emailError ? true : undefined}
          aria-describedby={emailError ? emailErrorId : undefined}
        />
        {emailError && (
          <p id={emailErrorId} role="alert" className="text-sm text-destructive">
            {emailError}
          </p>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor={roleId}>Role</Label>
        <Select
          name="role"
          value={role}
          onValueChange={(value) => {
            if (isRole(value)) setRole(value);
          }}
        >
          <SelectTrigger id={roleId} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ROLES.map((r) => (
              <SelectItem key={r} value={r}>
                {r}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {formError && (
        <p role="alert" className="text-sm text-destructive">
          {formError}
        </p>
      )}

      <div className="flex items-center gap-3">
        <Button type="submit" disabled={isPending}>
          {isPending ? 'Sending…' : 'Send invite'}
        </Button>
        <p role="status" className="text-sm text-muted-foreground">
          {sentTo ? `Invite sent to ${sentTo}.` : ''}
        </p>
      </div>
    </form>
  );
}
