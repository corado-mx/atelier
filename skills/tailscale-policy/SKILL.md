---
name: tailscale-policy
description: Writes and reviews the tailnet policy file for the platform's server and CI, with grants for every new access rule, Tailscale SSH rules in the top-level ssh section, owned tags, CI lanes that reach only their own targets, and tests and sshTests that prove each rule, then checks the file offline. Also covers the pinned Tailscale client version and safe client setting changes. Use when adding, removing or reviewing who or what can reach a host or port over the tailnet, adding a tag, giving CI or a person SSH, or editing policy.hujson. Not for debugging a connection that should already work, installing Tailscale, or Headscale.
# profiles: platform ops
---

# Tailscale policy

The tailnet policy decides who reaches what. The server takes SSH only over the tailnet, so a bad
policy can lock everyone out. Every rule ships with a test that would fail without it.

## Mistakes to avoid

| Mistake                                                   | Instead                                                                 |
| --------------------------------------------------------- | ----------------------------------------------------------------------- |
| A new rule written in `acls` (with `"action": "accept"`)  | A grant: no `action`, ports in `ip`                                     |
| SSH access written as a grant capability                  | A rule in the top-level `ssh` section, tested in `sshTests`             |
| A rule with no test, or tests that only `accept`          | A `tests` entry that accepts the target and denies its nearest neighbor |
| A CI tag that reaches `*`, every port, or SSH as root     | One target and its ports per CI lane                                    |
| Closing public SSH before tailnet SSH is proven           | `vps-bootstrap` order: prove the tailnet path first                     |
| An auth key in OpenTofu state, user-data, a file or a log | OIDC or an ephemeral key injected with `bws run --`                     |
| `tailscale up` to change one setting                      | `tailscale set --<flag>`; `up` resets the flags you leave out           |

## Steps

1. **Read** the policy file the project keeps under `infra/` (HuJSON: comments and trailing commas
   are allowed) and how it is applied there. Keep the file's existing legacy `acls`; write every
   new rule as a grant, and move an old rule to a grant when you touch it.
2. **Name the identities.** People come in through `groups`. Machines are tags, each owned in
   `tagOwners` by a group, never by one person.
3. **Write the grant**: `src`, `dst`, and `ip` with the exact ports (`tcp:443`). `"ip": ["*"]`
   only with a stated reason.
4. **Write the tests** for it: a `tests` entry from a source that should get in, with `accept` on
   the target port and `deny` on the nearest thing it must not reach. A changed SSH rule gets an
   `sshTests` entry with `accept`, `check` or `deny` per login user.
5. **Run the check** below, then the server-side validation the project uses (Tailscale's policy
   validate API runs the tests against the real tailnet; it is the authority).
6. **Prove a test can fail**: break the new grant in a scratch copy and confirm the check or
   Tailscale's validation fails. Tailscale's docs do not say outright that `tests` exercise grants;
   this step is how you know.

## Shapes

```hujson
{
  "groups": { "group:admins": ["admin@example.com"] },
  "tagOwners": {
    "tag:vps": ["group:admins"],
    "tag:ci-pr": ["group:admins"],
    "tag:ci-release": ["group:admins"],
    "tag:ci-evals": ["group:admins"],
    "tag:eval-runner": ["group:admins"],
  },
  "grants": [
    // Pull request previews run on the one server, behind Caddy on 8443 (tailnet only). The PR
    // lane probes a preview there and needs no other port; give previews their own tag and host
    // when they move off the server.
    { "src": ["tag:ci-pr"], "dst": ["tag:vps"], "ip": ["tcp:8443"] },
    // Release jobs deploy over Tailscale SSH (below); this opens port 22 for it.
    { "src": ["tag:ci-release"], "dst": ["tag:vps"], "ip": ["tcp:22"] },
    // Eval jobs reach the eval runner, nothing on the server.
    { "src": ["tag:ci-evals"], "dst": ["tag:eval-runner"], "ip": ["tcp:443"] },
    { "src": ["group:admins"], "dst": ["tag:vps"], "ip": ["tcp:22", "tcp:443"] },
  ],
  "ssh": [
    { "action": "check", "src": ["group:admins"], "dst": ["tag:vps"], "users": ["root", "admin"] },
    { "action": "accept", "src": ["tag:ci-release"], "dst": ["tag:vps"], "users": ["deploy"] },
  ],
  "tests": [
    {
      "src": "tag:ci-pr",
      "accept": ["tag:vps:8443"],
      "deny": ["tag:vps:22", "tag:eval-runner:443"],
    },
    { "src": "tag:ci-release", "accept": ["tag:vps:22"], "deny": ["tag:vps:5432"] },
    {
      "src": "tag:ci-evals",
      "accept": ["tag:eval-runner:443"],
      "deny": ["tag:vps:8443", "tag:vps:22"],
    },
    { "src": "admin@example.com", "accept": ["tag:vps:22", "tag:vps:443"] },
  ],
  "sshTests": [
    { "src": "admin@example.com", "dst": ["tag:vps"], "check": ["root", "admin"] },
    { "src": "tag:ci-release", "dst": ["tag:vps"], "accept": ["deploy"], "deny": ["root"] },
  ],
}
```

The three CI lanes join as ephemeral nodes with their tag through GitHub OIDC, so no auth key is
stored (see `github-actions`). Each lane's tests deny the targets of the other lanes.

## Rules

- **Grants for new rules.** Tailscale recommends grants for new and updated policies; ACLs still
  work but get no new features. A grant has no `action` and keeps ports in `ip`.
- **SSH lives in `ssh`.** Tailscale SSH rules are not grants. Tailscale's docs also want network
  access to port 22 for the same source; read the live SSH docs before you remove either half.
- **Root over SSH uses `check`**, which asks the person to sign in again. Never `accept` for root.
- **The admin path is sacred.** Never remove or narrow the admins' SSH path to the server in the
  same change as anything else, and keep a second session open while the new policy goes live.
- **Owned tags only.** Every tag used anywhere is in `tagOwners`, owned by a group.
- **Client version.** Install the newest stable release that is three days old ("LTS safe"); never
  the unstable track. On 2026-12-06 that is 1.106.3: 1.106.4 shipped on 2026-12-04, so it waits
  until 2026-12-07. Pin the version where it is installed.
- **Changing a client setting** is `tailscale set`, never `tailscale up` with partial flags.

## Check

```sh
node <this-skill-folder>/scripts/check-policy.mjs <policy-file> --json
```

It parses the HuJSON and exits 1 when:

- a tag is not in `tagOwners`;
- a port a grant opens has no `tests` entry, from one of the grant's sources or a member of its
  group, that accepts it;
- a tagged source has no test with a `deny`;
- an `ssh` rule's destination has no `sshTests` entry, or an `ssh` rule lets root in without `check`;
- a CI tag (`tag:ci-*`) reaches more than one destination, every port, a CIDR, an autogroup or `*`,
  or SSH as root, in a grant or a legacy ACL;
- `*` reaches a tag, or `autogroup:tagged` is a source.

It warns while legacy `acls` remain. It catches common mistakes, not every one, so a pass is not
proof. Exit 0, then the server-side validation, means done.
