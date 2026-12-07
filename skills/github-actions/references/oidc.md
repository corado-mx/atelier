# Use OIDC instead of long-lived tokens

When a job talks to a cloud provider, a registry or a tailnet that accepts GitHub's OIDC tokens,
grant `id-token: write` to that one job and exchange the token there. Store no access key.

## Why

- A stored key works from anywhere until someone rotates it; an OIDC token lasts minutes and names
  the repository, ref and environment it came from.
- The provider's trust policy can require a branch or an environment, which a stolen token cannot
  fake.
- A personal access token acts as a person and outlives their access.

## Wrong

```yaml
permissions:
  id-token: write # every job can mint tokens
jobs:
  deploy:
    steps:
      - run: ./deploy.sh
        env:
          CLOUD_KEY: ${{ secrets.CLOUD_KEY }}
```

## Right

```yaml
permissions: {}
jobs:
  deploy:
    environment: production
    permissions:
      contents: read
      id-token: write # exchange the OIDC token for a short-lived cloud credential
    steps:
      - name: Get a short-lived credential
        env:
          AUDIENCE: ${{ vars.CLOUD_AUDIENCE }}
        run: |
          jwt="$(curl -fsSL -H "Authorization: bearer ${ACTIONS_ID_TOKEN_REQUEST_TOKEN}" \
            "${ACTIONS_ID_TOKEN_REQUEST_URL}&audience=${AUDIENCE}" | jq -r .value)"
          echo "::add-mask::${jwt}"
          ./deploy.sh --id-token "${jwt}"
```
