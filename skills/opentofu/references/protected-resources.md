# Protect the server with `prevent_destroy` and `destroy = false` together

A resource whose loss loses data or service carries both settings in its `lifecycle` block.

## Why

- `prevent_destroy` lives only in the configuration. It "cannot prevent the remote object from
  being destroyed when the `resource` block is removed" (OpenTofu's resource behavior docs). A
  cleanup that deletes the block also deletes the guard, and the next apply deletes the server.
- `destroy = false` is stored in state. When the block is removed, or the plan wants to destroy it,
  OpenTofu plans a **forget**: it drops the resource from state and leaves the server running.
  Tested on OpenTofu 1.13.11: the plan reads "will be removed from the OpenTofu state but will not
  be destroyed (because lifecycle.destroy = false was configured before this resource was removed
  from the configuration)".
- A forced replacement of a `destroy = false` resource plans **forget and then create
  replacement** (`["forget", "create"]` in `tofu show -json`). On Hostinger that buys a second
  server and orphans the first. `plan-summary.mjs` fails on it; a person decides.

## Wrong

```hcl
resource "hostinger_vps" "web" {
  plan           = "hostingercom-vps-kvm2-usd-1m"
  data_center_id = 13
  template_id    = 1002
  password       = var.root_password # a secret in state, and a forced replacement on change

  lifecycle {
    prevent_destroy = true # gone the moment someone deletes this block
  }
}
```

## Right

```hcl
resource "hostinger_vps" "web" {
  plan           = "hostingercom-vps-kvm2-usd-1m"
  data_center_id = 13
  template_id    = 1002
  ssh_key_ids    = [hostinger_vps_ssh_key.admin.id]

  lifecycle {
    prevent_destroy = true  # refuses a destroy while the block exists
    destroy         = false # stored in state: a removed block is forgotten, not deleted
  }
}
```

To retire the server on purpose: merge a reviewed pull request that removes both settings, then
`tofu plan -destroy -out=tfplan`, read every line, and apply that file after a person approves.
