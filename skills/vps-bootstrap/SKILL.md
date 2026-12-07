---
name: vps-bootstrap
description: Takes a fresh Hostinger VPS on AlmaLinux to a hardened host joined to the tailnet, in a fixed order - provision with OpenTofu, first login, admin user, join Tailscale, prove SSH over the tailnet, harden, and only then close public SSH - with recovery access confirmed before any step that could lock the operator out. Use when setting up a new server, rebuilding one, writing its bootstrap runbook, or recovering from a lockout. Not for changing one setting on a server that is already running (use ansible-change or server-hardening).
# allow: server-paths its roles and examples name files on the target server
# profiles: platform ops
---

# VPS bootstrap

A new server is reachable over public SSH until the tailnet path is proven, and never after. Every
step runs through the skill it names; this skill holds the order and the point of no return. Start
from the `infra-ops` skill for the full picture.

## The mistakes this skill prevents

| Mistake                                                              | Instead                                                            |
| -------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Closing public SSH before SSH over the tailnet works                 | Step 7 proves it from a new session; step 9 closes                 |
| A Tailscale auth key in a `.tf` file, a variable, state or user-data | `bws run --` hands it to the Ansible join task, `no_log: true`     |
| `tailscale up` again to change one flag (it resets the others)       | `tailscale set --<flag>` after the first join                      |
| `StrictHostKeyChecking=no` on the first login                        | Compare the host key with the console's copy first                 |
| No way back in if SSH breaks                                         | Recovery mode checked in step 2, before any SSH or firewall change |

## Inputs

| Input                                                                           | Where it lives                                       |
| ------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Hostinger API token                                                             | Bitwarden Secrets Manager, read through `bws run --` |
| Tailscale auth key: single-use, pre-approved, tagged `tag:server`, short expiry | Bitwarden Secrets Manager                            |
| The admin's SSH public key                                                      | The repository (public half only)                    |
| A tailnet policy that grants admins `tcp:22` on `tag:server`                    | `tailscale-policy`                                   |

If any input is missing, write the runbook and stop before step 1.

## Steps

Run each step, check it, and record the output before the next one.

1. **Provision** with the `opentofu` skill: a `hostinger_vps` on the AlmaLinux template and a
   `hostinger_vps_ssh_key` with the admin's public key. `tofu plan -out=tfplan`, a person approves
   the plan, `tofu apply tfplan`. No secret and no `tailscale up` in a
   `hostinger_vps_post_install_script`. The generated root password sits in state: state is
   encrypted, and step 4 turns password login off.
2. **Trust the host key.** Open the server in Hostinger's console, read
   `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`, and compare it with the fingerprint the first
   `ssh root@<public-ip>` shows. Accept only on a match. Then **confirm recovery mode**, before any
   SSH or firewall change: start Hostinger's recovery mode for this server, check that the rescue
   shell lists the server's disk (`lsblk`), and stop it (see
   [references/lockout.md](references/lockout.md)). If it does not work, stop here.
3. **Create the admin user** with the `ansible-change` steps, over public SSH as root: a user in
   `wheel` with the admin's key, and a sudoers drop-in that lets that user run sudo without a
   password (the user has none), then the `selinux` role from `server-hardening`:

   ```yaml
   - name: Let the admin use sudo without a password
     ansible.builtin.copy:
       content: "{{ admin_user_name }} ALL=(ALL:ALL) NOPASSWD: ALL\n"
       dest: /etc/sudoers.d/90-admin
       owner: root
       group: root
       mode: '0440'
       validate: /usr/sbin/visudo -cf %s
   ```

   From a new session, `ssh <admin>@<public-ip> sudo -n true` must exit 0. If it does not, fix it
   here: step 4 turns root login off, and then this user is the only way to become root.

4. **Turn on key-only SSH** with the `ssh_hardening` role from `server-hardening` (no passwords, no
   root), still over public SSH, only after step 3's `sudo -n true` passed. Prove a new session as
   the admin with passwords off, and run `sudo -n true` in it again.
5. **Join the tailnet** with the Tailscale role in
   [references/tailscale-join.md](references/tailscale-join.md): the pinned package from Tailscale's
   stable repository, then one `tailscale up` with the auth key from `bws run --`. Later changes
   use `tailscale set`.
6. **Open SSH in the tailnet zone** with the `firewall` role from `server-hardening`, with
   `firewall_public_ssh: true` (public SSH still open).
7. **Prove SSH over the tailnet**, from a new terminal, keeping the public session open:

   ```sh
   ssh -o PasswordAuthentication=no -o KbdInteractiveAuthentication=no <admin>@<host>.<tailnet>.ts.net true
   ```

   Then point the inventory's `ansible_host` at the tailnet name and run a `--check` through it.
   Both must pass. If either fails, fix it here; never go on.

8. **Turn on security updates** with the `auto_updates` role, over the tailnet.
9. **Close public SSH** - the point of no return. Recovery mode was confirmed in step 2; if the
   server was rebuilt or its plan changed since, confirm it again. Then set
   `firewall_public_ssh: false`, run the `firewall` role through the `ansible-change` steps, and keep
   the tailnet session open until the Check passes.
10. **Record** the server's evidence: host key fingerprint, tailnet name, the check outputs, the
    date.

## Rules

- The public SSH session from step 3 stays open until step 7 passes; the tailnet session from
  step 7 stays open until step 9's check passes.
- The auth key is consumed once. It never appears in OpenTofu files, variables, state, user-data,
  shell history or a log. If it leaks, revoke it in the Tailscale admin console.
- Ansible connects by the tailnet name from step 7 on. A public-IP inventory entry is removed in
  step 9.
- A rebuild repeats every step; nothing is skipped because "it worked last time".

## Check

After step 9, all must hold:

| Check                                                                                       | Passes when                       |
| ------------------------------------------------------------------------------------------- | --------------------------------- |
| `ssh -o PasswordAuthentication=no <admin>@<host>.<tailnet>.ts.net true` from a new terminal | exit 0                            |
| `nc -z -w 5 <public-ip> 22` from a machine outside the tailnet                              | fails (port closed)               |
| `ssh <admin>@<host>.<tailnet>.ts.net sudo firewall-cmd --zone=public --list-services`       | no `ssh`                          |
| `ssh <admin>@<host>.<tailnet>.ts.net getenforce`                                            | `Enforcing`                       |
| A second run of the playbook through `recap-check.mjs` (`ansible-change`)                   | exit 0, `changed=0` on every host |

Any failure: stop, use the open session or recovery mode, and do not mark the server ready.
