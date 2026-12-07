# Rolling out baseline

One control per run: `--tags selinux`, then `--tags ssh`, then `--tags firewall`.
Keep the current session open. After each run, from a new terminal:
`ssh -o PasswordAuthentication=no -o KbdInteractiveAuthentication=no ops@vps1 true`
