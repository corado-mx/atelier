# The auth key goes from bws to tailscaled without touching OpenTofu, disk or logs

Join the tailnet from Ansible, once, with the auth key read from the environment `bws run --`
builds, written only to memory-backed `/run` with mode `0600`, and removed in an `always` block.

## Why

- A key in `hostinger_vps_post_install_script` or a `.tf` variable is stored in OpenTofu state and
  plan files, and the provider keeps the script. Anyone who reads them can join a machine to the
  tailnet.
- `tailscale up --auth-key=<key>` puts the key in the process list and in Ansible's task output.
  `--auth-key=file:<path>` reads it from a file instead.
- `tailscale up` resets every flag it is not given. After the first join, change one setting with
  `tailscale set`.
- Reading `tailscale status --json` first keeps the role idempotent: a joined host is not joined
  again.

## Wrong

```hcl
resource "hostinger_vps_post_install_script" "join" {
  name    = "join-tailnet"
  content = "tailscale up --auth-key=${var.tailscale_auth_key}"
}
```

## Right

```yaml
# roles/tailscale/tasks/main.yml (after adding the stable repository and starting tailscaled)
- name: Install the pinned Tailscale version
  ansible.builtin.dnf:
    name: 'tailscale-{{ tailscale_version }}'
    state: present

- name: Read the tailnet state
  ansible.builtin.command: tailscale status --json
  register: tailscale_status
  changed_when: false
  failed_when: false
  check_mode: false

- name: Join the tailnet once
  # rc first: on a fresh host, and in --check before the package exists, the command fails with
  # empty output, which from_json cannot read.
  when: >-
    tailscale_status.rc != 0
    or (tailscale_status.stdout | default('{}', true) | from_json).BackendState | default('') != 'Running'
  block:
    - name: Write the auth key to memory-backed storage
      ansible.builtin.copy:
        content: "{{ lookup('ansible.builtin.env', tailscale_auth_key_env) }}"
        dest: /run/tailscale-auth-key
        owner: root
        group: root
        mode: '0600'
      no_log: true
      diff: false

    - name: Join with the auth key
      ansible.builtin.command: >-
        tailscale up --auth-key=file:/run/tailscale-auth-key
        --hostname={{ tailscale_hostname }}
      changed_when: true
      no_log: true
  always:
    - name: Remove the auth key file
      ansible.builtin.file:
        path: /run/tailscale-auth-key
        state: absent
```

```sh
bws run -- uv run ansible-playbook -i inventory/hosts.yml playbooks/bootstrap.yml --tags tailscale --check --diff
```

The repository is `https://pkgs.tailscale.com/stable/rhel/<major>/$basearch` with `gpgcheck` and
`repo_gpgcheck` on; use the stable track, never unstable. Pin `tailscale_version` by the
`dependencies` skill's rule. The tag comes from the auth key; the tailnet policy decides what the
tag may reach (`tailscale-policy`).
