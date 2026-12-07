# Bootstrap

1. `bws run -- tofu plan -out=tfplan`, review, `bws run -- tofu apply tfplan`.
2. Compare `ssh-keygen -lf` output with the first login's fingerprint.
3. Install the tailscale package with Ansible.
4. `ssh -o PasswordAuthentication=no ops@vps1.tail0000.ts.net true`
5. Test Hostinger recovery mode, then `firewall-cmd --permanent --remove-service=ssh` and `firewall-cmd --reload`.
