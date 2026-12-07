# SSH is open only in the tailnet zone, and every firewalld change is both permanent and live

A `tailnet` zone holds the `tailscale0` interface and the admin services. The public zone carries
only what the internet needs, and loses `ssh` only after SSH over the tailnet is proven.

## Why

- `ListenAddress <tailnet IP>` fails at boot when sshd starts before Tailscale has its address, and
  then nobody gets in. A zone filters by interface, so sshd can listen everywhere.
- `--permanent` alone changes nothing until a reload; runtime alone is lost at the next reload or
  boot. In Ansible, `permanent: true` with `immediate: true` does both.
- AlmaLinux's public zone ships with `ssh`, `dhcpv6-client` and `cockpit`. Cockpit is not needed on
  a server managed by Ansible.
- Removing `ssh` from the public zone before tailnet SSH works locks you out until the provider's
  recovery mode is used.

## Wrong

```yaml
- name: Close SSH
  ansible.posix.firewalld:
    service: ssh
    permanent: true # not live until a reload, and closed before the tailnet is proven
    state: disabled
```

## Right

```xml
<!-- roles/firewall/templates/tailnet.xml.j2 -->
<?xml version="1.0" encoding="utf-8"?>
<zone target="default">
  <short>tailnet</short>
  <interface name="tailscale0"/>
{% for service in firewall_tailnet_services %}
  <service name="{{ service }}"/>
{% endfor %}
</zone>
```

```yaml
# roles/firewall/tasks/main.yml (after installing and starting firewalld)
- name: Write the tailnet zone
  ansible.builtin.template:
    src: tailnet.xml.j2
    dest: /etc/firewalld/zones/tailnet.xml
    mode: '0644'
  notify: Reload firewalld

- name: Load the tailnet zone before changing the public zone
  ansible.builtin.meta: flush_handlers

- name: Remove cockpit from the public zone
  ansible.posix.firewalld:
    zone: public
    service: cockpit
    permanent: true
    immediate: true
    state: disabled

- name: Allow Tailscale direct connections
  ansible.posix.firewalld:
    zone: public
    port: 41641/udp
    permanent: true
    immediate: true
    state: enabled

- name: Set public SSH
  ansible.posix.firewalld:
    zone: public
    service: ssh
    permanent: true
    immediate: true
    state: "{{ 'enabled' if firewall_public_ssh else 'disabled' }}"

# roles/firewall/handlers/main.yml
- name: Reload firewalld
  ansible.builtin.command: firewall-cmd --reload
  changed_when: true
```

`firewall_public_ssh` defaults to `true`. It becomes `false` in `group_vars` only after a new
session over the tailnet works with passwords off. Public web services (`http`, `https`) belong
in the public zone only for public Caddy hosts; tailnet-only hosts need `https` in the tailnet
zone. Check with `firewall-cmd --zone=public --list-services` and the same with `--permanent`:
both lists must match.
