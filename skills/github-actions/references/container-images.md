# Pin container images by tag and digest

Every `container:`, `services:` image and `docker://` action is written `name:tag@sha256:<digest>`.

## Why

- A tag such as `node:26` or `postgres:17` moves; the job runs whatever the registry serves that
  day. The digest fixes the exact bytes.
- A bare digest (`node@sha256:...`) pins, but nobody can read the version, and Renovate has no tag to
  follow, so it never updates it.
- With both, Renovate raises the tag and the digest together, and the pull request shows the
  version change.
- The checker fails a missing digest (`image-unpinned`) and a digest with no tag (`image-no-tag`).

Take the digest for the platform the runner uses from the registry (`docker buildx imagetools
inspect <name>:<tag>` prints the index digest), and recheck it when the tag changes.

## Wrong

```yaml
container:
  image: node:26.14.0-bookworm
services:
  db:
    image: postgres@sha256:<digest>
```

## Right

```yaml
container:
  image: node:26.14.0-bookworm@sha256:9f86aa4ebc43c4d83c6c53ed61ec5b969a5204c6c59af9ff36a1d566b9b6218f
services:
  db:
    image: postgres:17.6-bookworm@sha256:<digest of postgres:17.6-bookworm>
steps:
  - uses: docker://alpine:3.22@sha256:<digest of alpine:3.22>
```
