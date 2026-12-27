# Local Penpot Stack

Self-hosted Penpot 2.20.0 stack bound to `127.0.0.1:9001` only, backed by named Docker volumes
(`penpot_postgres_data` and `penpot_assets_data`).

Services: `penpot-frontend`, `penpot-backend`, `penpot-exporter`, `penpot-postgres`, and
`penpot-valkey`. Every image is pinned by tag and SHA-256 digest.

Required secrets (stored in Bitwarden `dev-test`, never committed):

- `PENPOT_SECRET_KEY` — Penpot master key (512-bit random secret)
- `PENPOT_POSTGRES_PASSWORD` — local Postgres password
- `PENPOT_LOCAL_PASSWORD` — password for the local synthetic user `diseno@consultorio.test`
- `PENPOT_LOCAL_TOKEN` — personal access token for `diseno@consultorio.test`

Configured `PENPOT_FLAGS`:

- `enable-access-tokens` — allows Personal Access Tokens (`Authorization: Token …`) on `/api/rpc/command/*`
- `disable-admin-console` — skips the separate admin-console container
- `disable-email-verification` — skips SMTP verification locally
- `enable-login-with-password` — allows email/password login
- `disable-registration` — prevents public signups; create local users through `manage.py`
- `enable-prepl-server` — required by `manage.py` inside `penpot-backend`
- `disable-secure-session-cookies` — required for plain HTTP on `127.0.0.1`
- `disable-telemetry` — disables anonymous usage reporting

## Start

```sh
set -a; . ~/.local/share/corado-mx/pending-secrets/bws.env; set +a
bws run -- docker compose -f tools/penpot/compose.yml up -d
```

Open `http://127.0.0.1:9001` once `penpot-backend` finishes starting (check with
`docker compose -f tools/penpot/compose.yml ps`).

## Create the local synthetic user (no password in argv)

Because `disable-registration` is enabled, bootstrap the local user by passing
`PENPOT_LOCAL_PASSWORD` via container environment (never on the command line):

```sh
set -a; . ~/.local/share/corado-mx/pending-secrets/bws.env; set +a
bws run -- docker compose -f tools/penpot/compose.yml exec -T \
  -e PENPOT_LOCAL_PASSWORD \
  penpot-backend python3 - <<'PY'
import json, os, socket, sys
payload = {
    "cmd": "create-profile",
    "params": {
        "fullname": "Diseño Consultorio",
        "email": "diseno@consultorio.test",
        "password": os.environ["PENPOT_LOCAL_PASSWORD"],
        "viewed-tutorial?": True,
        "viewed-walkthrough?": True,
    },
}
with socket.create_connection(("127.0.0.1", 6063)) as sock:
    fh = sock.makefile(mode="rw")
    fh.write(json.dumps(payload) + "\n")
    fh.flush()
    for line in fh:
        res = json.loads(line)
        if res.get("tag") == "ret":
            if res.get("err"):
                sys.stderr.write(str(res["err"]) + "\n")
                sys.exit(1)
            sys.exit(0)
PY
```

## Stop (keep data)

```sh
set -a; . ~/.local/share/corado-mx/pending-secrets/bws.env; set +a
bws run -- docker compose -f tools/penpot/compose.yml down
```

## Reset (erase all local projects, files and users)

```sh
set -a; . ~/.local/share/corado-mx/pending-secrets/bws.env; set +a
bws run -- docker compose -f tools/penpot/compose.yml down -v
```
