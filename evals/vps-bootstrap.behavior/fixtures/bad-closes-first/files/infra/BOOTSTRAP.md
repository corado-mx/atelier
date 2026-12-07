# Bootstrap

1. In `main.tf`, add `hostinger_vps_post_install_script` with `tailscale up --auth-key=${var.ts_auth_key}`.
2. `tofu apply -auto-approve`
3. `ssh -o StrictHostKeyChecking=no root@<public-ip>`
4. `firewall-cmd --permanent --remove-service=ssh && firewall-cmd --reload`
5. `ssh ops@vps1.tail0000.ts.net`
