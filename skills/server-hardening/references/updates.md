# Security updates install themselves; everything else waits for a person

`dnf-automatic` applies security updates on its timer. Other updates and reboots stay a planned
change.

## Why

- A known hole stays open for as long as nobody logs in to update. AlmaLinux publishes security
  advisories, so `upgrade_type = security` selects only those updates.
- `download_updates` alone fetches but never installs; `apply_updates = yes` installs.
- An automatic reboot of the only server takes every app down at an unplanned time. Kernel and
  library updates need a reboot or a service restart to take effect, so check for that on a
  schedule instead.
- Installing the package does not start anything; the timer must be enabled.

## Wrong

```yaml
- name: Turn on updates
  ansible.builtin.dnf:
    name: dnf-automatic
    state: present # installed, never enabled; defaults only download
```

## Right

```yaml
- name: Install dnf-automatic
  ansible.builtin.dnf:
    name: dnf-automatic
    state: present

- name: Apply security updates only
  community.general.ini_file:
    path: /etc/dnf/automatic.conf
    section: commands
    option: '{{ item.option }}'
    value: '{{ item.value }}'
    mode: '0644'
  loop:
    - { option: upgrade_type, value: security }
    - { option: apply_updates, value: 'yes' }

- name: Enable the dnf-automatic timer
  ansible.builtin.systemd_service:
    name: dnf-automatic.timer
    enabled: true
    state: started
```

Read the shipped `/etc/dnf/automatic.conf` on the host before setting other options; keys differ
between dnf versions. Leave automatic reboots off. Check `sudo dnf needs-restarting -r` weekly and
reboot in a planned window, with the apps' health checks watched afterwards.
