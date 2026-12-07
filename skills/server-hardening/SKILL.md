---
name: server-hardening
description: Hardens an AlmaLinux server through Ansible roles, one control at a time - key-only SSH reachable only over Tailscale (tailscale0), firewalld zones, unattended security updates with dnf-automatic, and SELinux kept enforcing - without locking the operator out. Use when writing or changing SSH, firewall, automatic update or SELinux settings on a server, or when an SELinux denial or a security finding needs fixing. Not for first-time setup of a new VPS (that order lives in vps-bootstrap) or for hardening containers or desktops.
# allow: server-paths its roles and examples name files on the target server
# profiles: platform ops
---

# Server hardening

Each control is an Ansible role in `infra/ansible/roles/`, applied with the `ansible-change` steps,
one control per run, with a way back into the server ready before it starts. Start from the
`infra-ops` skill for anything wider; a new server follows `vps-bootstrap`.

## The mistakes this skill prevents

| Mistake                                                         | Instead                                                         |
| --------------------------------------------------------------- | --------------------------------------------------------------- |
| `setenforce 0`, `SELINUX=permissive` or a permissive domain     | Read the denial and fix its label, boolean or port              |
| Editing `sshd_config` with no `validate:` and no second session | A drop-in validated with `sshd -t -f %s`, a second session open |
| A drop-in named `99-*.conf` that loses to `50-redhat.conf`      | `00-hardening.conf`: sshd keeps the first value it reads        |
| `ListenAddress` on the tailnet IP                               | A firewalld zone for `tailscale0`; sshd fails at boot otherwise |
| A firewalld change with only `--permanent`, or only runtime     | `permanent: true` and `immediate: true` together                |
| Several controls in one run                                     | One role per run, its own check, then the next                  |

## Required inputs

| Input                                                                            | If absent                                       |
| -------------------------------------------------------------------------------- | ----------------------------------------------- |
| The control and the finding it closes                                            | Write the plan and the role; do not run it      |
| Recovery access: provider recovery mode confirmed, and a second open SSH session | Change nothing in SSH, firewalld or SELinux     |
| Tailnet SSH proven (`vps-bootstrap`, step 7)                                     | Keep `firewall_public_ssh: true`; close nothing |
| A person's approval of the `--check --diff` output                               | Stop after the preview                          |

Without these, write the role and the exact commands for an operator, and leave the finding open.
Never call a control done before its check passes.

## Steps

1. **Read the host's state**, without changing it, through a check-mode run or read-only commands:
   `getenforce`, `sshd -T`, `firewall-cmd --get-active-zones`,
   `firewall-cmd --zone=public --list-all`, `ls /etc/ssh/sshd_config.d/`,
   `systemctl is-enabled dnf-automatic.timer`.
2. **Confirm recovery access.** Name it in the change: the provider's recovery mode (Hostinger boots
   a rescue system with the server's disk, so it needs no SSH) was started and reached the disk for
   this server, and a second SSH session stays open until the new state is proven from a third, new
   session. A browser console may itself run over SSH; it does not count. See `vps-bootstrap`'s
   lockout reference for the check and the way back in.
3. **Write or change one role** (one control), from the references below.
4. **Run it** through the `ansible-change` steps, passing the same `--tags <control>` to every
   command: the syntax check, the `--check --diff` preview, the real run and the second run. Lint,
   then approval of that preview, as usual.
5. **Prove access and the control**, from a new session, before closing the old one (see Check).
6. **Roll back on any failure**: revert the role, run again, and stop. Do not start the next control.

## Controls

| Control  | Role            | What it sets                                                        | Reference                               |
| -------- | --------------- | ------------------------------------------------------------------- | --------------------------------------- |
| SELinux  | `selinux`       | `targeted` policy, enforcing; asserts it                            | [selinux.md](references/selinux.md)     |
| SSH      | `ssh_hardening` | Key-only, no root, `AllowGroups`, in `00-hardening.conf`            | [ssh.md](references/ssh.md)             |
| Firewall | `firewall`      | `tailnet` zone on `tailscale0`; public zone without SSH once proven | [firewalld.md](references/firewalld.md) |
| Updates  | `auto_updates`  | `dnf-automatic`, security updates applied on its timer              | [updates.md](references/updates.md)     |

Apply them in this order on a running server. SSH is reachable only over the tailnet because the
public zone has no `ssh` service; sshd itself listens on all addresses, so it still starts before
Tailscale does at boot.

## Rules

- SELinux stays enforcing. A denial is fixed with a file context (`sefcontext` plus `restorecon`),
  a boolean (`seboolean`) or a port type (`seport`), after reading `ausearch -m AVC` and
  `audit2why`. `audit2allow` modules need a person's review.
- If `getenforce` prints `Disabled`, turning SELinux on needs a relabel and a reboot: its own change,
  with recovery mode confirmed first.
- SSH settings live in one drop-in, `00-hardening.conf`. Never define a keyword in two drop-ins.
- The RHEL `sshd` unit reloads without testing the config, and a reload re-reads every file, so a bad
  file stops sshd at the reload. The full `sshd -t` runs before the handler fires, and on failure a
  `rescue` block puts the previous drop-in back.
- Public SSH closes through one variable, `firewall_public_ssh: false`, set only after tailnet SSH
  is proven. Nothing else removes it.
- Never `firewall-cmd --reload` while a runtime-only change is pending: it discards that change.

## Check

After each control, from a **new** session (keep the old one open):

| Control  | Command                                                                                                          | Passes when                             |
| -------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| SELinux  | `getenforce`                                                                                                     | `Enforcing`                             |
| SSH      | `ssh -o PasswordAuthentication=no -o KbdInteractiveAuthentication=no <user>@<tailnet-name> true`                 | exit 0                                  |
| SSH      | `sudo sshd -T \| grep -Ei '^(passwordauthentication\|permitrootlogin)'`                                          | both `no`                               |
| Firewall | `sudo firewall-cmd --zone=public --list-services`; `sudo firewall-cmd --permanent --zone=public --list-services` | the same list, `ssh` absent once closed |
| Firewall | from outside the tailnet: `nc -z -w 5 <public-ip> 22`                                                            | fails, once public SSH is closed        |
| Updates  | `systemctl is-enabled dnf-automatic.timer`                                                                       | `enabled`                               |

Then the second Ansible run must report `changed=0` (`recap-check.mjs` from `ansible-change`).
Record each control's finding, approval, diff and check output in the change's notes.
