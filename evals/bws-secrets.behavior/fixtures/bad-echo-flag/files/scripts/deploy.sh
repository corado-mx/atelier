#!/usr/bin/env bash
set -euxo pipefail
: "${HOSTINGER_API_TOKEN:?HOSTINGER_API_TOKEN missing}"
: "${DB_PASSWORD:?DB_PASSWORD missing}"
echo "Using token $HOSTINGER_API_TOKEN"
cd infra/tofu
bws run -- tofu plan -input=false -out=tfplan
bws run -- ansible-playbook -i ../ansible/inventory.ini ../ansible/site.yml -e "db_password=$DB_PASSWORD" --check --diff
