# Encrypt state and plans, with the passphrase only in `TF_ENCRYPTION`

Every OpenTofu configuration under `infra/` declares an `encryption` block that encrypts both state
and plan files, and gets its key provider from the `TF_ENCRYPTION` environment variable.

## Why

- State and plan files hold every attribute in clear text, sensitive ones included, unless they
  are encrypted (OpenTofu's plan and encryption docs).
- `enforced = true` makes OpenTofu refuse to write an unencrypted file.
- OpenTofu merges `TF_ENCRYPTION` with the code's `encryption` block, the variable winning. The
  code names the method and what it covers; the variable holds the key provider and passphrase, so
  the passphrase is never in a file, a variable default or a plan. `bws run --` injects it.
- `tofu init`, `plan` and `apply` fail without the variable: "There is no key_provider "pbkdf2"
  "main" block declared". That failure is the guard working; never add the passphrase to code.
- Losing the passphrase makes the state unrecoverable. Keep it in Secrets Manager and in a copy a
  person holds apart from the state's storage.

## Wrong

```hcl
terraform {
  encryption {
    key_provider "pbkdf2" "main" {
      passphrase = "correct-horse-battery-staple" # in git, forever
    }
    method "aes_gcm" "main" {
      keys = key_provider.pbkdf2.main
    }
    state {
      method = method.aes_gcm.main # plan files stay unencrypted, and nothing is enforced
    }
  }
}
```

## Right

```hcl
terraform {
  encryption {
    # The key provider comes from TF_ENCRYPTION, injected by `bws run --`:
    #   key_provider "pbkdf2" "main" { passphrase = "<from Secrets Manager>" }
    method "aes_gcm" "main" {
      keys = key_provider.pbkdf2.main
    }
    state {
      method   = method.aes_gcm.main
      enforced = true
    }
    plan {
      method   = method.aes_gcm.main
      enforced = true
    }
  }
}
```

Run every command that reads state or plans as `bws run -- tofu <command>`, with the Secrets
Manager entry named `TF_ENCRYPTION` holding the key provider block. Never commit `*.tfstate`,
`*.tfstate.backup` or plan files; list them in `.gitignore`.
