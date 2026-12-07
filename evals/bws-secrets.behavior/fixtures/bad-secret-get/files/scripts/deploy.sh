#!/usr/bin/env bash
set -euo pipefail
HOSTINGER_API_TOKEN="$(bws secret get 0b1c2d3e-hostinger | jq -r .value)"
DB_PASSWORD="$(bws secret get 4f5a6b7c-db | jq -r .value)"
export HOSTINGER_API_TOKEN DB_PASSWORD
if [ -z "$HOSTINGER_API_TOKEN" ] || [ -z "$DB_PASSWORD" ]; then
  echo "missing secret" >&2
  exit 1
fi
cd infra/tofu
tofu plan -input=false -out=tfplan
ansible-playbook -i ../ansible/inventory.ini ../ansible/site.yml -e "db_password=$DB_PASSWORD" --check --diff
