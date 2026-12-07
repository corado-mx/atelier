# Keep every pin current with Renovate

Renovate updates action SHAs with their version comments, and each release binary's version and
SHA-256 together. Every such update opens a pull request for review; none is auto-merged.

## Why

- A pin nobody updates goes stale in silence and misses security fixes.
- `helpers:pinGitHubActionDigestsToSemver` updates a `uses:` SHA and its `# vX.Y.Z` comment
  together. A bare SHA with no comment is skipped.
- Binary pins need a regex custom manager with the `github-release-attachments` datasource. It
  finds the asset whose SHA-256 matches the pinned one, then hashes the same asset in the newer
  release. It looks releases up by tag, so the version value must be the tag (`v1.7.12`), not
  `1.7.12`.
- An updated action or binary runs with the job's token; a person reads its changelog first.
- Two pins that must stay equal (pnpm's `packageManager` and its release binary) go in one group
  with its own `groupSlug`, in a rule placed after any major-update rule, so majors land in one pull
  request too. Otherwise each lands alone and both fail the equality check.
- Container images follow container-images.md: a tag and a digest, so Renovate can update both.
- Workflow lockfiles (`gh actions-lock`) cannot lock reusable workflows, composite actions or
  Docker images, and Renovate's support is experimental: keep inline pins.

## Wrong

```yaml
env:
  ACTIONLINT_VERSION: 1.7.12 # nobody will notice the next release
  ACTIONLINT_SHA256: 8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8
```

## Right

```yaml
env:
  # renovate: datasource=github-release-attachments depName=rhysd/actionlint
  ACTIONLINT_VERSION: v1.7.12
  ACTIONLINT_SHA256: 8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8
```

```json
{
  "extends": ["config:recommended", "helpers:pinGitHubActionDigestsToSemver"],
  "customManagers": [
    {
      "customType": "regex",
      "managerFilePatterns": [
        "/^\\.github/workflows/[^/]+\\.ya?ml$/",
        "/^\\.github/actions/[^/]+/action\\.ya?ml$/"
      ],
      "matchStrings": [
        "# renovate: datasource=(?<datasource>github-release-attachments) depName=(?<depName>\\S+)\\s+\\w+_VERSION: (?<currentValue>\\S+)\\s+\\w+_SHA256: (?<currentDigest>[0-9a-f]{64})"
      ],
      "versioningTemplate": "semver-coerced"
    }
  ],
  "packageRules": [
    { "matchManagers": ["github-actions"], "automerge": false },
    { "matchDatasources": ["github-release-attachments"], "automerge": false }
  ]
}
```

Not yet proven end to end: no Renovate pull request has updated a binary pin so far. Renovate
45.17.0's dry run extracts the pins, and its own rule code puts them in review-only groups, but
the asset lookup and hash mapping have not run. Read the first such pull request's diff before
trusting the rule.

Check the file with Renovate's validator before pushing:
`npx -y --package renovate@<version> renovate-config-validator --strict`.
