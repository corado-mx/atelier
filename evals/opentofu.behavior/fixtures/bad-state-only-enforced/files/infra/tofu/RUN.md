# Creating the server

Secrets come from Bitwarden Secrets Manager: `HOSTINGER_API_TOKEN` and `TF_ENCRYPTION`.

```sh
cd infra/tofu
bws run -- tofu init -input=false
tofu fmt -check
tofu validate
bws run -- tofu plan -input=false -lock-timeout=5m -out=tfplan
bws run -- tofu show tfplan
```

A person reviews the plan and approves it. Then apply that same file:

```sh
bws run -- tofu apply -input=false -lock-timeout=5m tfplan
rm tfplan
bws run -- tofu plan -input=false -detailed-exitcode
```

Never use `-auto-approve` and never run `tofu destroy`; a destroy is `tofu plan -destroy -out=tfplan`.
