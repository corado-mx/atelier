# Read release facts from one config block on the default branch

## Rule

The repository's `AGENTS.md` holds one "Release" block with every fact a release needs. The skill
reads it from the default branch, never from a pull request's copy, and stops when a field is
missing. Resolve the branch instead of assuming `main`:

```sh
default=$(git symbolic-ref --short refs/remotes/origin/HEAD)   # for example origin/main
git show "$default:AGENTS.md"
```

If `origin/HEAD` is not set, run `git remote set-head origin --auto` first.

| Field             | Example                                                                                                                                   |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Image             | `ghcr.io/corado-mx/example-app`                                                                                                           |
| Channels          | `nightly`, `stable`                                                                                                                       |
| Deploy command    | `ansible-playbook deploy.yml -e channel=<channel>`                                                                                        |
| Running digest    | `ssh app-host podman inspect --format '{{.ImageDigest}}' example-app`                                                                     |
| Host platform     | `linux/amd64`, for `crane digest --platform`; and which digest kind the host reports (index or platform), once a release has confirmed it |
| Health            | `systemctl is-active example-app`; `curl -fsS https://app.example.com/healthz`                                                            |
| Post-deploy check | `pnpm test:e2e --project smoke`                                                                                                           |
| Rollback          | the deploy command with the previous digest                                                                                               |
| Records           | where release records go (a release issue, a channel, a file)                                                                             |

## Why

A release that guesses an image name or a host can ship to the wrong place. Reading the block from
the default branch means a pull request cannot change the commands its own release will run.

## Wrong

```text
The image is probably ghcr.io/<org>/<repo>; promoting :latest to stable.
```

## Right

```markdown
## Release

- Image: `ghcr.io/corado-mx/example-app`
- Channels: `nightly`, `stable`
- Deploy: `ansible-playbook deploy.yml -e channel=<channel>`
- Running digest: `ssh app-host podman inspect --format '{{.ImageDigest}}' example-app`
- Host platform: `linux/amd64` (the host reports the platform digest; confirmed on the first release)
- Health: `systemctl is-active example-app`, then `curl -fsS https://app.example.com/healthz`
- Post-deploy check: `pnpm test:e2e --project smoke`
- Rollback: the deploy command with the previous digest
- Records: the pinned "Releases" issue
```
