# Use OIDC instead of long-lived tokens

When a job talks to a cloud provider, a registry or a tailnet that accepts GitHub's OIDC tokens,
grant `id-token: write` to that one job and exchange the token there. Store no access key. The
provider trusts only tokens whose `sub` names this repository and a protected environment.

## Why

- A stored key works from anywhere until someone rotates it; an OIDC token lasts minutes and names
  the repository, ref and environment it came from.
- `id-token: write` is not a gate. A pull request from a branch in the same repository can add it
  to its own copy of the workflow and mint a token. Only the provider's trust policy stops that
  token, so pin `sub` to the repository and environment, such as
  `repo:my-org/my-repo:environment:production`, plus the audience. Never trust a branch or
  `pull_request` subject, and never a wildcard. The environment's required reviewers then decide
  who gets a credential.
- Repositories created after 2026-07-15 get an immutable subject with owner and repository IDs
  (`repo:OWNER@OWNER-ID/REPO@REPO-ID:...`). Pin the format your repository's tokens carry.
- A personal access token acts as a person and outlives their access.

GitHub documents `ACTIONS_ID_TOKEN_REQUEST_URL` and `ACTIONS_ID_TOKEN_REQUEST_TOKEN` for actions;
the `curl` form below is how its docs show them, and was not run here in a `run:` step. If they are
empty, mint the token in an `actions/github-script` step (`core.getIDToken(audience)`, then
`core.setSecret`) and pass it on as a step output.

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
