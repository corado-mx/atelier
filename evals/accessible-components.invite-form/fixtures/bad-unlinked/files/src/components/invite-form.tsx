import { useState } from 'react';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { useInvite } from '../team/use-invite';

export function InviteForm() {
  const { invite, isPending } = useInvite();
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const valid = email.includes('@');

  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        const result = await invite({ email, role: 'Viewer' });
        if (result.ok) {
          setEmail('');
          setSent(true);
        } else setError(result.message);
      }}
    >
      <Label htmlFor="email">Email</Label>
      <Input id="email" value={email} onChange={(event) => setEmail(event.target.value)} />
      {error && <p className="text-destructive">{error}</p>}
      <Button type="submit" disabled={!valid || isPending}>
        Send invite
      </Button>
      {sent && <p role="status">Invite sent.</p>}
    </form>
  );
}
