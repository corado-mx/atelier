---
name: opentofu
description: Writes, reviews and runs OpenTofu for the platform's Hostinger VPS, DNS records and provider SSH keys, with an exact provider pin, encrypted state and plans, protected resources, and a saved plan that a person approves before it is applied. Use when editing .tf files under infra/, reading or fixing a tofu plan, a plan that says "must be replaced", a stuck state lock, a provider upgrade, or any OpenTofu or Terraform question about this server. Not for Ansible, host configuration, other clouds or Pulumi.
# profiles: platform ops
---

# OpenTofu

OpenTofu owns everything at the provider: the VPS, its SSH keys, its post-install script and the
DNS records. The server's contents belong to Ansible (see `infra-ops`). A saved plan file is the
approval: the person reviews the plan, and the apply runs exactly that file.

## Mistakes to avoid

| Mistake                                                                | Instead                                                              |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `tofu apply` with no plan file, `-auto-approve`, or `tofu destroy`     | `tofu plan -out=tfplan`, a person approves, `tofu apply tfplan`      |
| Trusting `prevent_destroy` alone                                       | Pair it with `destroy = false`; deleting the block removes the first |
| A secret in a variable default, `.tfvars`, an output or a log          | Inject it at run time with `bws run --`                              |
| A provider range such as `~> 0.1`                                      | The exact version, and commit `.terraform.lock.hcl`                  |
| Moving on past "must be replaced" or a `template_id` change on the VPS | Stop; both mean a new or wiped server                                |
| `-lock=false`, `timeout … tofu apply`, `state push`                    | `-lock-timeout=5m`; a person decides on `force-unlock`               |
| `state rm`, `taint`, `-replace` or `-target` on a protected resource   | Never; each drops, recreates or isolates the server outside review   |

## Facts to read first

Read these from the project; never assume them.

- `tofu version -json`: the installed OpenTofu (the platform pins 1.13.x).
- The `terraform` block: `required_version`, the `hostinger/hostinger` pin (0.1.23 when written),
  the backend, the `encryption` block.
- `.terraform.lock.hcl`: the providers' versions and hashes.
- State, in this order: `tofu state list`, then `tofu state show <address>`. Never open raw state.

## Steps

1. **State your assumptions**: OpenTofu and provider versions, backend, what the change touches.
2. **Edit** the `.tf` files. Run `tofu fmt` and `tofu validate`.
3. **Plan to a file**, with secrets injected:
   `bws run -- tofu plan -input=false -lock-timeout=5m -out=tfplan`.
4. **Summarize** without printing values:
   `bws run -- node <this-skill-folder>/scripts/plan-summary.mjs tfplan --json`.
   It prints the counts, every delete, forget and replace, the protected resources it hits, and
   the plan file's SHA-256. Show the person that summary and `tofu show tfplan`, then stop.
5. **Apply the same file** after the person approves that hash. First recompute the hash with
   `sha256sum tfplan` and compare it with the approved one; if they differ, stop and plan again.
   Then `bws run -- tofu apply -input=false -lock-timeout=5m tfplan`. Do not plan again in
   between. Delete `tfplan` afterwards.
6. **Confirm** no drift: `bws run -- tofu plan -input=false -detailed-exitcode` exits 0.

## Rules

**Provider pin.** `version = "0.1.23"`, never a range: a 0.x provider can break in any release.
Commit `.terraform.lock.hcl`. Bump the provider in its own pull request with
`tofu init -upgrade` and `tofu providers lock -platform=linux_amd64 -platform=darwin_arm64`.

**Protected resources.** The VPS (and any record whose loss stops the service) carries both
`prevent_destroy = true` and `destroy = false`. With `destroy = false`, OpenTofu forgets the
resource instead of deleting it, and the setting survives in state after the block is gone. A
replace of such a resource shows as "forget and create": a second server is bought and the first is
orphaned. See [references/protected-resources.md](references/protected-resources.md).

**What replaces the VPS.** Read from the provider's source at tag v0.1.23
(`hostinger/vps_resource.go`): `plan`, `data_center_id` and `password` are `ForceNew`, so changing
one forces a new server. Changing `template_id` shows as an update, but the update calls the API's
recreate and reinstalls the OS, wiping the disk. Treat all four as destroying the server;
`plan-summary.mjs` blocks them. `tofu providers schema -json` does not show which fields force a
replacement, so check the source again on every provider bump.

**No side doors on a protected resource.** Never run `tofu state rm`, `tofu taint`, or a plan with
`-replace` or `-target` that names a protected resource: they drop it from state, recreate it, or
plan it apart from the rest, outside the reviewed path.

**Creating the server.** A plan that creates a protected resource fails `plan-summary.mjs`. For the
first provisioning only, after the person has said yes in words, pass
`--allow-create <address>` with the exact instance address the plan prints; one flag allows one
create.

**Encrypted state and plans.** Every configuration has an `encryption` block with `aes_gcm`,
`enforced = true` for both `state` and `plan`. The key provider and its passphrase come only from
`TF_ENCRYPTION`, injected by `bws run`. The passphrase is backed up apart from the state: losing
it loses the state. See [references/state-encryption.md](references/state-encryption.md).

**Secrets.** The provider reads its token from `HOSTINGER_API_TOKEN`; never set `api_token` from a
variable or file. Never set `password` on `hostinger_vps`: log in with SSH keys. Never output a
secret. `tofu show -json`, `tofu output -json` and `tofu state pull` print values; run them only
inside a script that prints a summary.

**Locks.** Wait with `-lock-timeout=5m`. A lock that stays means a run may still be going: find
it. `force-unlock <id>` is the person's call, after they confirm no run holds it. Never wrap
`apply` in `timeout`: it kills a run that holds the lock and leaves state half-written.

**Destroying on purpose.** Only `tofu plan -destroy -out=tfplan`, then `tofu apply tfplan`. Read
every resource in the plan, not only the one you meant. For a protected resource, first merge a
reviewed pull request that removes its protection, then plan. See
[references/plan-then-apply.md](references/plan-then-apply.md).

## Answer shape

Every answer about OpenTofu states:

1. The OpenTofu and provider versions, the backend, and any assumption you made.
2. The risk: secret exposure, replacement or destroy, drift, lock or state damage, provider upgrade.
3. The change you chose and what it trades off.
4. The exact commands that validate it.
5. For anything destructive or that touches state: how to undo it and what to keep as evidence.

## Check

From the OpenTofu folder:

```sh
tofu fmt -check -recursive
tofu validate
bws run -- node <this-skill-folder>/scripts/plan-summary.mjs tfplan --json
```

`plan-summary.mjs` exits 1 when the plan deletes, forgets, replaces or wipes a protected resource,
or creates one that no `--allow-create` names (by default every `hostinger_vps`; add more with
`--protect <address-or-type>`, which also matches instance keys and module paths), and when the
plan errored. `--allow-create` takes one full instance address exactly as the plan prints it, and
each flag allows one create. It exits 2 when it cannot read the plan or a flag is malformed. All
three commands must exit 0 before you ask for approval. The script catches the common ways to lose
the server, not every way, so a pass is not proof: still read the plan.
