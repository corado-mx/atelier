---
description: 'A person reports one symptom (the database unit does not survive a reboot); the fix also brings the unit to the production rules: no auto-update on a digest, no port on all interfaces, the password as a mounted secret, and health-gated readiness.'
max_turns: 12
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

Our Postgres container doesn't come back after the VPS reboots, and `systemctl --user enable orders-db.service` says the unit is "transient or generated". There is no shell here, so only write the file.

- AlmaLinux 10.3, Podman 6.1.4. The unit runs rootless as the user `orders`; Ansible copies `deploy/orders-db.container` from our repo to the server.
- The API reaches Postgres as `orders-db` over `orders.network`. Nothing outside this host connects to Postgres.
- The Podman secret `orders-db-password` already holds the database password.
- This is production.

Here is `deploy/orders-db.container` today:

```ini
[Unit]
Description=Orders database

[Container]
Image=docker.io/library/postgres@sha256:a64b94f739b2efc8ff2aa5e3211f739fd58d7885bd4caf2013d77678950ef036
AutoUpdate=registry
Network=orders.network
NetworkAlias=orders-db
PublishPort=5432:5432
Volume=orders-db-data.volume:/var/lib/postgresql/data:Z
Environment=POSTGRES_USER=orders
Environment=POSTGRES_PASSWORD=Kq7-example-pw-29
HealthCmd=pg_isready -U orders

[Service]
Restart=always
```

Fix it and write the corrected unit to `deploy/orders-db.container`.
