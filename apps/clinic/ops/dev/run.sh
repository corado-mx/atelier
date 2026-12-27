#!/usr/bin/env bash
# Run a command inside the pinned dev image against an isolated non-root Postgres on a private network.
# Usage: [WS=<name>] apps/clinic/ops/dev/run.sh <command...>
# Runs with apps/clinic mounted at /work as the calling user (no root chown, no root-owned files).
# Postgres container, database name, network, and target volume are suffixed by $WS/branch + worktree hash.
set -euo pipefail
app=$(cd "$(dirname "$0")/../.." && pwd)
uid=$(id -u)
gid=$(id -g)

path_hash=$(printf '%s' "$app" | sha256sum | cut -c1-8)
raw_suffix=${WS:-$(git -C "$app" rev-parse --abbrev-ref HEAD 2>/dev/null || basename "$app")}
base_slug=$(printf '%s' "$raw_suffix" | tr '[:upper:]' '[:lower:]' | tr -cs 'a-z0-9-' '-' | sed 's/^-//;s/-$//' | cut -c1-30)
slug="${base_slug:-clinic}-${path_hash}"
db_slug=$(printf '%s' "$slug" | tr '-' '_' | cut -c1-50)

net=${DOCKER_NET:-consultorio-net-${slug}}
pg=${DOCKER_PG:-consultorio-pg-${slug}}
db=${POSTGRES_DB:-clinic_${db_slug}}
target_vol=${TARGET_VOLUME:-atelier-target-${slug}}
cargo_vol=${CARGO_VOLUME:-consultorio-cargo}
npm_vol=${NPM_VOLUME:-consultorio-npm}
pg_image='postgres:17-alpine@sha256:742f40ea20b9ff2ff31db5458d127452988a2164df9e17441e191f3b72252193'

dockerfile_hash=$(sha256sum "$app/ops/dev/Dockerfile" | cut -c1-12)
dev_tag="consultorio-dev:${dockerfile_hash}"
if ! docker image inspect "$dev_tag" >/dev/null 2>&1; then
  build_args=()
  if [ -n "${DOCKER_BUILD_NETWORK:-}" ]; then
    build_args+=(--network "$DOCKER_BUILD_NETWORK")
  fi
  docker build "${build_args[@]}" -t "$dev_tag" "$app/ops/dev" >&2
fi
dev_image_id=$(docker image inspect --format='{{.Id}}' "$dev_tag")

# Empty named volumes inherit the 1777 permissions of /cache/* in the dev image on first mount
# (no root chown container needed).
for vol in "$cargo_vol" "$target_vol" "$npm_vol"; do
  docker volume inspect "$vol" >/dev/null 2>&1 || docker volume create "$vol" >/dev/null
done

docker network inspect "$net" >/dev/null 2>&1 || docker network create "$net" >/dev/null
if ! docker ps --format '{{.Names}}' | grep -qx "$pg"; then
  docker run -d --rm --name "$pg" --network "$net" \
    --user 70:70 \
    --tmpfs /var/lib/postgresql/data:uid=70,gid=70 \
    --tmpfs /var/run/postgresql:uid=70,gid=70 \
    -e POSTGRES_PASSWORD=consultorio -e "POSTGRES_DB=$db" \
    "$pg_image" >/dev/null
  until docker exec "$pg" pg_isready -U postgres -d "$db" >/dev/null 2>&1; do sleep 1; done
fi

docker run --rm --network "$net" \
  --user "$uid:$gid" \
  -v "$app":/work -w /work \
  --mount type=tmpfs,destination=/cache/home,tmpfs-mode=1777 \
  -v "$cargo_vol":/cache/cargo/registry \
  -v "$target_vol":/cache/target \
  -v "$npm_vol":/cache/npm \
  -e HOME=/cache/home \
  -e CARGO_HOME=/cache/cargo \
  -e CARGO_TARGET_DIR=/cache/target \
  -e npm_config_cache=/cache/npm \
  -e "DATABASE_URL=postgres://postgres:consultorio@$pg/$db" \
  -e CARGO_TERM_COLOR=never \
  "$dev_image_id" bash -c "$*"
