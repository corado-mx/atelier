# Prove a way back in before closing a way in

Before the first SSH or firewall change, confirm a path into the server that needs neither SSH nor
the tailnet, and keep a working session open until each new path is proven.

## Why

- After step 9 of the bootstrap, SSH works only over the tailnet. If `tailscaled` stops, the auth
  key expires before the join, or a policy change drops the grant, SSH is gone.
- An open session survives a firewall reload and an sshd reload; a new session tests the new state.
  Closing the old one first leaves nothing to undo a mistake with.
- Hostinger's recovery mode boots the server from a rescue system with its disk available, so it
  works even when sshd, firewalld or Tailscale on the server are broken. A browser terminal that
  connects over SSH may not.

## Wrong

```text
1. set firewall_public_ssh: false and run the playbook
2. close the terminal
3. try ssh over the tailnet - it hangs; no other way in
```

## Right

```text
1. Before any SSH or firewall change (bootstrap step 2), start recovery mode for this server in
   hPanel or the Hostinger API; confirm the rescue shell opens and lists the server's disk (lsblk).
   Stop recovery mode.
2. Keep the tailnet session open.
3. Set firewall_public_ssh: false; preview, approve and run it.
4. From a new terminal, ssh over the tailnet with passwords off. Only then close the old session.
```

## Getting back in

1. Start recovery mode. Mount the server's root file system (find it with `lsblk`).
2. Undo the change that broke access, on the mounted disk. For a closed public zone, add
   `<service name="ssh"/>` back to `etc/firewalld/zones/public.xml`. For a bad SSH drop-in, move
   `etc/ssh/sshd_config.d/00-hardening.conf` aside.
3. Relabel what you touched: a file created or replaced from the rescue system has no SELinux
   label, and with SELinux enforcing, firewalld or sshd may be denied reading it at boot. Run
   `touch <mnt>/.autorelabel` (where `<mnt>` is the mount point) so the next boot relabels the disk;
   it takes a few extra minutes.
4. Stop recovery mode, boot normally, log in, and fix the cause with the `ansible-change` steps, so
   the repository and the server agree again. Then repeat the bootstrap from the step that failed.
