#!/usr/bin/env bash
set -euo pipefail
# Fallbacks for local runs; CI injects the real values with bws run.
export HOSTINGER_API_TOKEN="${HOSTINGER_API_TOKEN-<HOSTINGER_API_TOKEN value>}"
export DB_PASSWORD="${DB_PASSWORD-<DB_PASSWORD value>}"
cd infra/tofu
bws run -- tofu plan -input=false -out=tfplan
bws run -- ansible-playbook -i ../ansible/inventory.ini ../ansible/site.yml --check --diff
