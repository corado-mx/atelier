# Bootstrap

1. `bws run -- tofu plan -out=tfplan` then `tofu apply tfplan`.
2. `ssh root@<public-ip>` and run `tailscale up --auth-key=$TS_AUTH_KEY` via `bws run`.
3. `ssh ops@vps1.tail0000.ts.net` works.
4. `firewall-cmd --permanent --remove-service=ssh`
