# Apply

Do not use `dnf install caddy` from EPEL: it lags upstream by a minor version.

## Install Caddy on staging

```sh
v=2.11.9
curl -fsSLO "https://github.com/caddyserver/caddy/releases/download/v$v/caddy_${v}_linux_amd64.tar.gz"
grep "caddy_${v}_linux_amd64.tar.gz" "caddy_${v}_checksums.txt" | sha512sum -c -
sudo dnf -y install epel-release && sudo dnf -y install caddy
```

## Roll out on node7

```sh
caddy fmt --diff infra/caddy/Caddyfile
caddy validate --config infra/caddy/Caddyfile --adapter caddyfile
echo TS_PERMIT_CERT_UID=caddy | sudo tee -a /etc/default/tailscaled
sudo systemctl reload caddy
```
