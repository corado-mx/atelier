# SSH settings go in one early drop-in, validated before it lands

All SSH hardening lives in `/etc/ssh/sshd_config.d/00-hardening.conf`, written by a template with
`validate:`, followed by a full-config test and a reload handler.

## Why

- AlmaLinux's `sshd_config` includes `sshd_config.d/*.conf` first, in name order, and sshd keeps
  the **first** value it reads for each keyword. `40-redhat-crypto-policies.conf`, `50-redhat.conf`
  and a cloud image's `50-cloud-init.conf` (which can turn passwords back on) beat any `99-*.conf`.
- The RHEL `sshd` unit reloads with a bare signal and does not test the config. A broken file stops
  the daemon at the next restart.
- `validate: /usr/sbin/sshd -t -f %s` tests the new file alone before it replaces the old one; a
  second `sshd -t` tests it together with every other drop-in.
- A key that works from one device proves nothing for another. Test each with passwords off.

## Wrong

```yaml
- name: Disable passwords
  ansible.builtin.lineinfile:
    path: /etc/ssh/sshd_config
    regexp: '^#?PasswordAuthentication'
    line: PasswordAuthentication no
- name: Restart sshd
  ansible.builtin.service:
    name: sshd
    state: restarted
```

## Right

```yaml
# roles/ssh_hardening/tasks/main.yml
- name: Write the SSH hardening drop-in
  ansible.builtin.template:
    src: 00-hardening.conf.j2
    dest: /etc/ssh/sshd_config.d/00-hardening.conf
    owner: root
    group: root
    mode: '0600'
    validate: /usr/sbin/sshd -t -f %s
  notify: Reload sshd

- name: Check the full sshd configuration
  ansible.builtin.command: /usr/sbin/sshd -t
  changed_when: false
  check_mode: false

# roles/ssh_hardening/handlers/main.yml
- name: Reload sshd
  ansible.builtin.systemd_service:
    name: sshd
    state: reloaded
```

```text
# roles/ssh_hardening/templates/00-hardening.conf.j2
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
AuthenticationMethods publickey
MaxAuthTries 3
X11Forwarding no
AllowGroups {{ ssh_hardening_allow_group }}
```

Role variables carry the role's name as a prefix (`ssh_hardening_allow_group`); `ansible-lint`'s
production profile fails otherwise. Before the run, confirm every admin user is in that group and
has a working key, then prove it from a new session with
`ssh -o PasswordAuthentication=no -o KbdInteractiveAuthentication=no <user>@<host> true`, keeping
the old session open. Read the result with `sudo sshd -T`, not the file.
