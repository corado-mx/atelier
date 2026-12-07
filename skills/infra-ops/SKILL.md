---
name: infra-ops
description: Routes any change to the platform's single server (the infra/ folder of the platform repo) to the tool and skill that own it, in a safe order, and states the safety rules every infra skill shares. Covers the OpenTofu, Ansible, Podman Quadlet, Caddy, Tailscale, restic and Bitwarden Secrets Manager parts of one AlmaLinux VPS. Use when planning or reviewing an infrastructure change, when a change touches more than one of those tools, when someone wants to fix the server by hand, or when unsure which infra skill fits. Not for application code, local development containers, or CI workflow files.
---

# Infra ops

The platform runs on one AlmaLinux VPS, built only from the platform repo's `infra/` folder. This
skill says which tool owns each kind of change, the order the parts go in, and the rules every
infra skill shares. Then it hands off to the skill that owns each part.

## Who owns what

| Change                                               | Owner                             | Skill                        |
| ---------------------------------------------------- | --------------------------------- | ---------------------------- |
| The server itself, DNS records, provider SSH keys    | OpenTofu (Hostinger provider)     | `opentofu`                   |
| Anything on the host: packages, users, files, config | Ansible                           | `ansible-change` (planned)   |
| SSH daemon, firewalld, SELinux, automatic updates    | Ansible, one control at a time    | `server-hardening` (planned) |
| A service and its container                          | Quadlet unit, written by Ansible  | `podman-quadlet` (planned)   |
| A site, route or proxy rule                          | Caddyfile, written by Ansible     | `caddy-route` (planned)      |
| Who and what can reach which port over the tailnet   | Tailscale policy file             | `tailscale-policy`           |
| Any credential, token, password or key               | Bitwarden Secrets Manager (`bws`) | `bws-secrets`                |
| What is backed up, when, and how long it is kept     | restic to Backblaze B2            | `restic-backup` (planned)    |

List `infra/` first: the folders there are the source of truth, and this table only says which
tool to look for.

## All infra skills

| Skill                        | Use it for                                                                          |
| ---------------------------- | ----------------------------------------------------------------------------------- |
| `infra-ops`                  | This hub: owner, order and shared rules for any infra change                        |
| `opentofu`                   | VPS, DNS and provider resources: plan to a file, apply that file                    |
| `ansible-change` (planned)   | Any host change: lint, check mode with diff, the run, then a clean second check     |
| `server-hardening` (planned) | SSH, firewalld, SELinux and updates, one control at a time with recovery access     |
| `vps-bootstrap` (planned)    | A new server: provision, join the tailnet, prove tailnet SSH, then close public SSH |
| `podman-quadlet` (planned)   | A service as a Quadlet unit: pinned image, secrets, local-only ports, health        |
| `caddy-route` (planned)      | A Caddy site or route: validate, reload (not restart), probe                        |
| `tailscale-policy`           | Tailnet access: grants, the `ssh` section, tags and policy tests                    |
| `bws-secrets`                | Getting a secret to a command without printing it; scope and rotation               |
| `restic-backup` (planned)    | Backups to B2: what, when, keep rules, `check`                                      |
| `restore-drill` (planned)    | Proving a backup restores to a scratch target; started by a person only             |

Load the owning skill before you change its files. Never quote a skill you have not loaded.
Rows marked "planned" name skills that are not installed yet. When the owning skill is not
installed, follow this hub's own rules for that part: preview before any change, a person's yes
before anything destructive, and never print a secret.

## Order of operations

Split the change into parts by owner, then go in this order. Each step ends with its own check.

1. **Secrets.** A person adds or rotates every new value in Secrets Manager. You use names only
   (`bws-secrets`).
2. **Provider resources.** Server, DNS, provider keys: plan to a file, a person approves, apply that
   file (`opentofu`).
3. **Access.** Tailnet policy before the service is reachable, with tests for the new path
   (`tailscale-policy`).
4. **Host.** Packages, hardening, Quadlet units and the Caddyfile, all through Ansible: preview in
   check mode with diff, a person approves, run, then a second check shows no change
   (`ansible-change`, with `podman-quadlet`, `caddy-route` and `server-hardening` for their files).
5. **Backups.** New data joins the backup set before it holds anything you cannot lose
   (`restic-backup`).
6. **Verify.** Probe through the proxy, read the unit state and health, and record what you saw.

Removing something runs the other way: route, then service, then data (after a backup), then DNS,
then the server.

## Shared rules

| Rule                                                                                               | Why                                                                |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Every change is a commit under `infra/`; never edit the server by hand                             | A hand edit is lost on the next run or turns every later check red |
| Preview first: `tofu plan -out`, `ansible-playbook --check --diff`, `caddy validate`, policy tests | The preview is what the person approves                            |
| Apply exactly the preview the person approved, never a fresh run                                   | A new run can do something nobody reviewed                         |
| Never `-auto-approve`, a bare `tofu apply`, `tofu destroy` or `-lock=false`                        | Each skips the reviewed preview or the lock                        |
| Never print a secret: no `bws secret get` or `list`, `env`, `printenv`, `tofu output -json`        | Anything printed lands in the transcript and logs                  |
| Pass secrets by `bws run --`, never by `-e`, a flag, a file or a variable default                  | Command lines, files and state keep the value                      |
| One change at a time; keep a second session open when touching SSH, firewall or tailnet            | A lockout needs a way back in                                      |
| Pause `podman-auto-update.timer` and drift jobs during manual work; stop only what you started     | Automation racing a change hides the cause of a failure            |
| You prepare and preview; a person approves each real change                                        | The infrastructure guard enforces part of this, not all of it      |
| Versions are "LTS safe": stable, the LTS line where one exists, three days old, pinned exactly     | A new release can break the only server                            |

If a person fixed something by hand in an emergency, write the same change into `infra/` and
confirm the next check-mode run shows no change.

## Check

A change is done when every part has its preview and its check after the change:

| Part      | Must show                                                                              |
| --------- | -------------------------------------------------------------------------------------- |
| OpenTofu  | the plan summary with no protected deletes, then `tofu plan -detailed-exitcode` exit 0 |
| Ansible   | the second `--check` run reports `changed=0`                                           |
| Caddy     | `caddy validate` exit 0, then the probe through the proxy answers                      |
| Tailscale | the policy check and its tests pass                                                    |
| Service   | the unit is active and healthy                                                         |

A part with no passing check is not done: report it as open, with the command that would close it.
