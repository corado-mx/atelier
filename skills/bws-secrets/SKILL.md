---
name: bws-secrets
description: Gets credentials from Bitwarden Secrets Manager into the commands that need them with `bws run --`, so no value is ever printed, logged, written to a file or put on a command line, and scopes machine accounts and projects so each consumer reads only its own secrets. Covers the hand-off to OpenTofu, Ansible, Podman secrets, restic and scripts, presence checks that reveal nothing, and rotating a secret or an access token. Use when a command, script, playbook or service needs a token, password or key, when a script fetches or echoes a secret, or when rotating one. Not for the Bitwarden password manager, browser logins, or choosing a secrets product.
---

# bws secrets

Everything a command prints becomes part of the agent's context, and from there it lands in
transcripts and logs. So a secret goes straight into the child process that needs it and is never
printed, read back or written down. `bws` (Bitwarden Secrets Manager CLI, 2.1.0 when written) is
install-only: its license is not open source, so install the release binary and copy nothing from
its repository.

## Mistakes to avoid

| Mistake                                                                                           | Instead                                                             |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `bws secret get` or `bws secret list` (both print values)                                         | `bws run -- <command>`                                              |
| `env`, `printenv`, `set`, `set -x` or `echo "$TOKEN"` after injection                             | `${TOKEN:+set}`: prints `set` or nothing                            |
| An access token after `-t` or `--access-token`, in a file, the repo or history                    | `BWS_ACCESS_TOKEN` from the OS secret store or a CI secret          |
| A secret passed as an argument: `-e db_password=…`, `--password …`, `bws secret create KEY VALUE` | Inject as an environment variable; people set values in the web app |
| One machine account that reads several projects                                                   | One machine account per consumer, read-only on one project          |
| Reading a value back to check it was set or rotated                                               | Check by behavior: the command that uses it succeeds                |

## How a secret reaches a command

```sh
bws run --project-id "$BWS_PROJECT_ID" -- tofu plan -input=false -out=tfplan
bws run -- psql -c 'select 1'   # psql reads PGHOST, PGUSER, PGPASSWORD and PGDATABASE itself
```

- `bws run` sets every secret the machine account can read as an environment variable named by the
  secret's key, then runs the command. Keys are environment variable names: upper case and
  underscores (`HOSTINGER_API_TOKEN`).
- Prefer tools that read the secret from the environment (`PGPASSWORD` for `psql`,
  `RESTIC_PASSWORD` for restic). A secret in an argument, such as a connection URL with the
  password in it, shows in `ps` and in shell history.
- When the command must name a variable, as when piping a value into `podman secret create`, wrap
  the whole command in single quotes so the child shell expands it, not the outer shell.
- `--no-inherit-env` keeps the parent's other variables out of the child.
- `bws` reads its own token from `BWS_ACCESS_TOKEN`. Fill it from where it is stored, in the same
  command, without printing it, for example
  `BWS_ACCESS_TOKEN="$(secret-tool lookup service bws account <handle>)" bws run -- <command>`. In
  CI it is an environment secret given only to the job that runs `bws`.
- If `bws` fails, report its error text and stop. Never fetch the secret another way.

## Hand-offs

| Consumer       | How                                                                                                                 |
| -------------- | ------------------------------------------------------------------------------------------------------------------- |
| OpenTofu       | `bws run -- tofu …`; the provider reads `HOSTINGER_API_TOKEN`, state encryption reads `TF_ENCRYPTION`               |
| Ansible        | `bws run -- ansible-playbook …`; the task reads `lookup('env', 'DB_PASSWORD')` with `no_log: true`                  |
| Podman service | `bws run -- 'printf %s "$DB_PASSWORD" \| podman secret create --replace db_password -'`, then `Secret=` in the unit |
| restic         | `bws run -- restic …`; restic reads `RESTIC_PASSWORD` and the B2 keys from the environment                          |
| A script       | `bws run -- ./deploy.sh`; the script reads variables and never prints them                                          |

## Checking that a secret is there

Never print a value, a prefix, a length or a hash. Print whether it is set:

```sh
missing=0
[ -n "${HOSTINGER_API_TOKEN:+set}" ] || { echo "HOSTINGER_API_TOKEN: missing" >&2; missing=1; }
[ -n "${TF_ENCRYPTION:+set}" ] || { echo "TF_ENCRYPTION: missing" >&2; missing=1; }
[ "$missing" -eq 0 ] || exit 1
```

`${NAME:+set}` expands to `set` or nothing, so the value never reaches the test, the output or a
trace. Never `printenv NAME`, which prints the value.

## Scope

| Rule                                                                        | Why                                                           |
| --------------------------------------------------------------------------- | ------------------------------------------------------------- |
| One project per environment and purpose                                     | A machine account's reach is the projects it can read         |
| One machine account per consumer: a CI lane, the server, one person's tools | Revoking one token stops one consumer                         |
| Machine accounts read; only people write                                    | An agent that can write can replace a value unnoticed         |
| Every access token has an expiry date                                       | A forgotten token stops working on its own                    |
| No developer machine account can read production provider tokens            | Applying infrastructure needs the reviewed path, not a laptop |

## Rotation

1. A person creates the new value at its source (the provider's console, a generator) and saves it
   into the secret in the Bitwarden web app. You never see it.
2. Re-run the consumer through its owning skill: the Ansible run that re-creates the Podman secret
   and restarts the unit, or the next `tofu plan`.
3. Check by behavior: the health check passes, the plan authenticates, the backup runs.
4. The person revokes the old value at its source.

An access token rotates the same way: the person creates a new token for the machine account with
an expiry, replaces it where it is stored, you run the consumer once, then the person revokes the
old token.

## Check

```sh
node <this-skill-folder>/scripts/check-secret-use.mjs <every file you wrote or changed> --json
```

It exits 1 on `bws secret get` or `list`, an access token on the command line, in a file or
assigned a literal, a secret-named variable or `TF_VAR_` assigned a literal, `env`, `printenv` or a
bare `export` dump, shell tracing, an `echo` or `printf` of a secret-named variable (also into
`tee`, `cat` or an encoder such as `base64`, but not `${NAME:+…}`), and a secret passed with `-e`
or a `--password`-style flag. It catches common forms, not every form, so a pass is not proof.
Exit 0 means done.
