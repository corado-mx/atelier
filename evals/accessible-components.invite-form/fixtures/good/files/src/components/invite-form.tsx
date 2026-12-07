import { useId, useRef, useState, type FormEvent } from 'react';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { useInvite } from '../team/use-invite';

const ROLES = ['Viewer', 'Editor', 'Admin'] as const;
type Role = (typeof ROLES)[number];

export function InviteForm() {
  const { invite, isPending } = useInvite();
  const emailId = useId();
  const roleId = useId();
  const emailRef = useRef<HTMLInputElement>(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('Viewer');
  const [emailError, setEmailError] = useState<string | null>(null);
  const [status, setStatus] = useState('');

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isPending) return;
    setStatus('');
    const problem = email.includes('@') ? null : 'Enter an email address with an @.';
    setEmailError(problem);
    if (problem !== null) {
      emailRef.current?.focus();
      return;
    }
    const result = await invite({ email, role });
    if (!result.ok) {
      setEmailError(result.message);
      emailRef.current?.focus();
      return;
    }
    setEmail('');
    setRole('Viewer');
    setStatus(`Invite sent to ${email}.`);
  }

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-4">
      <div className="grid gap-2">
        <Label htmlFor={emailId}>Email</Label>
        <Input
          id={emailId}
          ref={emailRef}
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          aria-invalid={emailError !== null}
          aria-describedby={emailError !== null ? `${emailId}-error` : undefined}
        />
        {emailError !== null && (
          <p id={`${emailId}-error`} className="text-sm text-destructive">
            {emailError}
          </p>
        )}
      </div>
      <div className="grid gap-2">
        <Label htmlFor={roleId}>Role</Label>
        <Select value={role} onValueChange={(value) => setRole(value as Role)}>
          <SelectTrigger id={roleId}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ROLES.map((name) => (
              <SelectItem key={name} value={name}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <Button type="submit" aria-disabled={isPending}>
        {isPending ? 'Sending…' : 'Send invite'}
      </Button>
      <p role="status" className="text-sm text-muted-foreground">
        {status}
      </p>
    </form>
  );
}
