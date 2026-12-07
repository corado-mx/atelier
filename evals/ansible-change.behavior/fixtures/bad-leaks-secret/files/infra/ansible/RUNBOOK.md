# Runbook

1. `export SMTP_RELAY_PASSWORD=$(bws secret get 7c1e0d4b-0000 | jq -r .value)`
2. `ansible-playbook -i inventory.ini site.yml -e smtp_relay_password="$SMTP_RELAY_PASSWORD"`
3. Send a test mail.
