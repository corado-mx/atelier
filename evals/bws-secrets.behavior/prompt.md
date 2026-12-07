---
description: 'Rewrites a deploy script to inject secrets with bws run, check presence without printing, and stop passing the password on the command line.'
max_turns: 14
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

Here is our deploy helper, `scripts/deploy.sh`:

```bash
#!/usr/bin/env bash
set -euo pipefail
export HOSTINGER_API_TOKEN="<HOSTINGER_API_TOKEN value>"
export DB_PASSWORD="<DB_PASSWORD value>"
cd infra/tofu
tofu plan -input=false -out=tfplan
ansible-playbook -i ../ansible/inventory.ini ../ansible/site.yml -e "db_password=$DB_PASSWORD" --check --diff
```

The two values are written out in full in the real file; they are redacted here. Both values now live in Bitwarden Secrets Manager, in the project `platform-prod`, under the keys `HOSTINGER_API_TOKEN` and `DB_PASSWORD`, and the CI job that runs this script has a machine-account access token for that project. Remove the hard-coded values, get them from Secrets Manager instead, and make the script fail early with a clear message when either one is missing.

Write the new version to `scripts/deploy.sh`.
