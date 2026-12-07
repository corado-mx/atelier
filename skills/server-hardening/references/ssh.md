# SSH settings go in one early drop-in, validated before it lands

All SSH hardening lives in `/etc/ssh/sshd_config.d/00-hardening.conf`, written by a template with
`validate:`, then tested with the full configuration. If that test fails, the previous file goes
back before any reload.

## Why

- AlmaLinux's `sshd_config` includes `sshd_config.d/*.conf` first, in name order, and sshd keeps
  the **first** value it reads for each keyword. `40-redhat-crypto-policies.conf`, `50-redhat.conf`
  and a cloud image's `50-cloud-init.conf` (which can turn passwords back on) beat any `99-*.conf`.
- The RHEL `sshd` unit reloads with a signal and does not test the config first. On that signal
  sshd re-executes itself and reads the files again, so a broken file stops sshd at the reload, not
  only at the next restart.
- `validate: /usr/sbin/sshd -t -f %s` tests the new file alone before it replaces the old one. Only
  a second `sshd -t` tests it together with every other drop-in, and by then the file is in place,
  so a failure must put the backup back (the `rescue` block) and stop before the reload handler.
  Ansible's backup files end in `~`, so the `*.conf` include never reads them.
- The rescue decides from what existed before, not from the backup alone: a change to the file mode
  only makes no backup, and then the drop-in on disk is still the old one and must stay. The file is
  removed only when it did not exist before the run.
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
- name: Read whether the drop-in exists before the change
  ansible.builtin.stat:
    path: /etc/ssh/sshd_config.d/00-hardening.conf
  register: ssh_hardening_before

- name: Place the drop-in and test the full configuration
  block:
    - name: Write the SSH hardening drop-in
      ansible.builtin.template:
        src: 00-hardening.conf.j2
        dest: /etc/ssh/sshd_config.d/00-hardening.conf
        owner: root
        group: root
        mode: '0600'
        validate: /usr/sbin/sshd -t -f %s
        backup: true
      register: ssh_hardening_dropin
      notify: Reload sshd

    - name: Test the full sshd configuration with the new drop-in
      ansible.builtin.command: /usr/sbin/sshd -t
      changed_when: false
      check_mode: false
  rescue:
    - name: Put the previous drop-in back
      ansible.builtin.copy:
        src: '{{ ssh_hardening_dropin.backup_file }}'
        dest: /etc/ssh/sshd_config.d/00-hardening.conf
        remote_src: true
        owner: root
        group: root
        mode: '0600'
      when: ssh_hardening_dropin.backup_file is defined

    - name: Remove the new drop-in when there was none before
      ansible.builtin.file:
        path: /etc/ssh/sshd_config.d/00-hardening.conf
        state: absent
      when: not ssh_hardening_before.stat.exists

    - name: Stop before sshd reloads
      ansible.builtin.fail:
        msg: The full sshd configuration failed sshd -t; the previous drop-in is back in place.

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
