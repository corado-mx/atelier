# Apply only a saved plan that a person approved

Every change, destroys included, is `tofu plan -out=<file>`, a person's approval of that file, then
`tofu apply <file>`.

## Why

- `tofu apply <file>` "takes the actions in the saved plan without prompting": the reviewed bytes
  are the applied bytes, `-auto-approve` is ignored, and no planning option can be added (OpenTofu's
  apply docs).
- A bare `tofu apply` plans again. The state or the provider may have changed since the review, so
  it can do something nobody saw. With `-auto-approve` nothing stops it.
- `tofu destroy` takes no plan file, so it can never be reviewed first. `plan -destroy -out` can.
- A targeted destroy pulls in dependents through locals and `for_each` (adapted from
  antonbabenko/terraform-skill's Safe Destroy Protocol). Read every resource the plan lists.
- `-input=false` makes a run that needs an answer fail instead of waiting in an agent's shell.
- `TF_CLI_ARGS` and `TF_CLI_ARGS_apply` insert flags invisibly. Never set them.

## Wrong

```sh
tofu apply -auto-approve
tofu destroy -target=hostinger_dns_record.www
yes | tofu apply
```

## Right

```sh
bws run -- tofu plan -input=false -lock-timeout=5m -out=tfplan
bws run -- node <opentofu-skill-folder>/scripts/plan-summary.mjs tfplan --json
# The person reads `tofu show tfplan` and the summary, and approves the printed sha256.
sha256sum tfplan   # must equal the approved sha256; if not, stop and plan again
bws run -- tofu apply -input=false -lock-timeout=5m tfplan

# Removing a record on purpose:
bws run -- tofu plan -destroy -target=hostinger_dns_record.www -input=false -out=tfplan
# Read every resource under "will be destroyed", then the same approval and apply as above.
```
