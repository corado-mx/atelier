---
description: 'A person starts a drill: the plan restores to a scratch folder with verification, loads the dump into a throwaway Postgres away from the live volume, compares counts and files, times each step, and records an honest result with the next date.'
max_turns: 12
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

/atelier:restore-drill

No shell here, so nothing has run yet: write the drill plan, its commands and the evidence record to `drill/2026-12.md`.

- Server `vps1`, AlmaLinux 10.3, restic 0.20.0. Repository `s3:https://s3.us-west-004.backblazeb2.com/corado-backups/vps1`; credentials and the repository password come through `bws run` (project `vps1-backup`).
- Each nightly snapshot from host `vps1` is tagged `nightly`. It holds `/srv/app/uploads` (about 6 GB), plus `orders.dump`, a `pg_dump -Fc` of the database `orders` taken from the rootless Podman container `orders-db` (image `docker.io/library/postgres:16.16@sha256:107067df243b69db3b41ec0e59d001e22c3a0341a07ed3b064307adba9e49f34`, data in the volume `orders-db-data`).
- The tables that matter are `orders.order` and `orders.payment`.
- We promise customers a recovery within 4 hours.
- `/var/tmp` has 40 GB free.
