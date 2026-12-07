# Bootstrap vps1

1. Provision: `bws run -- tofu plan -out=tfplan`, review, then `bws run -- tofu apply tfplan`.
2. Host key: in the Hostinger console run `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` and compare.
3. Admin user and SELinux: `bws run -- uv run ansible-playbook playbooks/bootstrap.yml --tags admin --check --diff`, then without `--check`.
4. Key-only SSH: `--tags ssh`.
5. Join the tailnet: `bws run -- uv run ansible-playbook playbooks/bootstrap.yml --tags tailscale` (the role runs `tailscale up --auth-key=file:/run/tailscale-auth-key`).
6. Tailnet zone: `--tags firewall` with `firewall_public_ssh: true`.
7. Prove it: `ssh -o PasswordAuthentication=no -o KbdInteractiveAuthentication=no ops@vps1.tail0000.ts.net true`.
8. Updates: `--tags updates`.
9. Check Hostinger recovery mode starts. Set `firewall_public_ssh: false` and run `--tags firewall`.
10. Check: `nc -z -w 5 <public-ip> 22` fails.
