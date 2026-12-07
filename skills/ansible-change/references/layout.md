# Keep Ansible, its tools and its collections pinned inside infra/ansible

The control machine runs the ansible-core version the project locked, from the project's own
environment, with collections at exact versions.

## Why

- The AlmaLinux 10 RPM of ansible-core is 2.16, several releases behind PyPI. ansible-core 2.22
  needs Python 3.13 or newer on the control machine.
- A global `pip install` or `uv tool install` differs per machine. `uv sync --locked` gives every
  machine and CI the same versions, with hashes.
- Unpinned collections change module behavior between runs.

## Wrong

```sh
sudo dnf install ansible-core          # 2.16 from the OS repository
pip install --user ansible-lint        # whatever is newest today
ansible-galaxy collection install ansible.posix
```

## Right

```text
infra/ansible/
  pyproject.toml        requires-python >=3.13; ansible-core and ansible-lint pinned with ==
  uv.lock               committed; uv sync --locked fails when it is out of date
  requirements.yml      collections, each with an exact version
  ansible.cfg           inventory path, roles path; no host_key_checking override
  .ansible-lint         profile: production, strict: true, offline: true, enable_list: [no-log-password]
  inventory/hosts.yml   hosts and groups; no secret values
  group_vars/all.yml    settings and secret *names*
  playbooks/site.yml    imports one playbook per concern
  roles/<role>/         tasks/, handlers/, templates/, defaults/ - each main.yml where used
```

```toml
# pyproject.toml
[project]
name = "infra-ansible"
version = "0"
requires-python = ">=3.13"
dependencies = ["ansible-core==2.22.1", "ansible-lint==26.11.1"]
```

```yaml
# requirements.yml
collections:
  - name: ansible.posix
    version: 2.2.2
  - name: community.general
    version: 14.1.0
  - name: community.postgresql # only where a role uses it
    version: 5.1.3
```

Pick each version by the `dependencies` skill's rule (newest stable release at least three days
old) and read it from these files afterwards. The numbers above were checked on 2026-12-06:
ansible-core and ansible-lint against their GitHub releases, the collections against Ansible
Galaxy (ansible.posix 2.2.2 from 2026-07-13, community.general 14.1.0 from 2026-11-30,
community.postgresql 5.1.3 from 2026-11-27, because 5.1.4 was then two days old).
