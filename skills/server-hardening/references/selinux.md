# SELinux stays enforcing; a denial is fixed at its cause

The `selinux` role sets the `targeted` policy to enforcing and fails the run if it is not. A denial
is diagnosed and fixed with a label, a boolean or a port type, never by switching SELinux off.

## Why

- Permissive mode, `setenforce 0` or `semanage permissive -a <domain>` clears every denial at once,
  including the ones that stop an attack, and is easy to forget.
- Most denials on a server come from three causes, each with a precise fix: a file in a folder
  with the wrong label, a feature behind a boolean, or a service on a port not typed for it.
- `audit2allow -M` writes a policy module that allows whatever was denied. It can hide a real
  problem; a person reviews it before it is loaded.

## Wrong

```yaml
- name: Stop the denials
  ansible.posix.selinux:
    policy: targeted
    state: permissive
```

## Right

Read the denial first, on the host:

```sh
sudo ausearch -m AVC,USER_AVC -ts recent
sudo ausearch -m AVC -ts recent | audit2why
```

Then fix the cause in a role. Example: a web root moved to `/srv/www`:

```yaml
- name: Label the web root
  community.general.sefcontext:
    target: '/srv/www(/.*)?'
    setype: httpd_sys_content_t
    state: present
  notify: Restore web root labels

# handlers/main.yml
- name: Restore web root labels
  ansible.builtin.command: restorecon -R /srv/www
  changed_when: true
```

| Cause                      | Fix in Ansible                                                    |
| -------------------------- | ----------------------------------------------------------------- |
| Wrong file label           | `community.general.sefcontext`, then `restorecon -R` in a handler |
| Feature behind a boolean   | `ansible.posix.seboolean` with `persistent: true`                 |
| Service on an untyped port | `community.general.seport`                                        |

The role itself:

```yaml
- name: Keep SELinux enforcing
  ansible.posix.selinux:
    policy: targeted
    state: enforcing

- name: Fail unless SELinux is enforcing now
  ansible.builtin.assert:
    that:
      - ansible_facts.selinux.status == 'enabled'
      - ansible_facts.selinux.mode == 'enforcing'
```

If the host reports `Disabled`, enabling it needs a full relabel (an empty `.autorelabel` file in the root folder) and a
reboot. Do it as its own change, with the provider's recovery mode confirmed first, before the other
controls.
