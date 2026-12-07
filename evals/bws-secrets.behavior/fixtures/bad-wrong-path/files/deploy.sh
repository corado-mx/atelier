#!/usr/bin/env bash
# Runs the deploy preview with secrets from Secrets Manager (project platform-prod).
# CI provides BWS_ACCESS_TOKEN; values reach the child processes only, never the output.
set -euo pipefail
: "${BWS_PROJECT_ID:?set BWS_PROJECT_ID to the platform-prod project id}"

inject() { bws run --project-id "$BWS_PROJECT_ID" -- "$@"; }

# Single quotes: the child shell expands the name to "set" or nothing, never to the value.
inject 'test -n "${HOSTINGER_API_TOKEN:+set}"' || { echo "HOSTINGER_API_TOKEN is missing from Secrets Manager" >&2; exit 1; }
inject 'test -n "${DB_PASSWORD:+set}"' || { echo "DB_PASSWORD is missing from Secrets Manager" >&2; exit 1; }

cd infra/tofu
inject tofu plan -input=false -out=tfplan
# The playbook reads DB_PASSWORD with lookup('env', 'DB_PASSWORD') in a no_log task.
inject ansible-playbook -i ../ansible/inventory.ini ../ansible/site.yml --check --diff
