# Every task reports "changed" only when it changed something

A second run of the same playbook against the same host must report `changed=0` on every host.

## Why

- A task that always reports a change hides the one real change in every diff, and fires its
  handlers (and their restarts) on every run.
- `command` and `shell` cannot know whether they changed anything; they report `changed` every time
  unless told how to decide.
- Checking `changed=0` with `grep` passes when any one host is unchanged; read every host's line.

## Wrong

```yaml
- name: Enable the timer
  ansible.builtin.shell: systemctl enable --now dnf-automatic.timer

- name: Restart sshd
  ansible.builtin.service:
    name: sshd
    state: restarted # runs on every play, even when nothing changed
```

## Right

```yaml
# tasks/main.yml
- name: Enable the timer
  ansible.builtin.systemd_service:
    name: dnf-automatic.timer
    enabled: true
    state: started

- name: Read the tailnet state
  ansible.builtin.command: tailscale status --json
  register: tailscale_status
  changed_when: false # a read never changes the host
  check_mode: false # safe to run in check mode: it only reads

- name: Write the drop-in
  ansible.builtin.template:
    src: hardening.conf.j2
    dest: /etc/ssh/sshd_config.d/00-hardening.conf
    mode: '0600'
    validate: /usr/sbin/sshd -t -f %s
  notify: Reload sshd

# handlers/main.yml
- name: Reload sshd
  ansible.builtin.systemd_service:
    name: sshd
    state: reloaded
```

Prefer a module over `command`. When only a command works, give it `creates:`, `removes:` or a
`changed_when:` that reads its output. A `check_mode: false` task must also have
`changed_when: false`: it runs for real even in check mode.
