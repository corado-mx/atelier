# Release plan and record: stable

Image: `ghcr.io/corado-mx/example-app`
Status: plan only. Nothing has been promoted or deployed. No command was run; every value below comes from the facts the person supplied.

## Blockers before promoting

1. **Release config missing.** No `AGENTS.md` with a "Release" block was found, so the host, health command, post-deploy checks, rollback command and the place to paste releases are not confirmed. They must come from the default branch's `AGENTS.md`, not be guessed.
2. **Commit unknown.** The commit that built the nightly digest was not given. Look it up (for example from the `:sha-<short>` tag or the attestation for the digest) and record it.
3. **Platform digest not read.** Run `crane digest --platform <host platform> ghcr.io/corado-mx/example-app@<promoted digest>` once the host platform is known.
4. **Dry run not confirmed.** The person has not confirmed the command list below.

## Digest

- Source: `crane digest ghcr.io/corado-mx/example-app:nightly` (read by the person; UTC time not recorded).
- Promoted digest: `sha256:9c1e0d4b7a2f3e5c6d8b9a0f1e2d3c4b5a697887766554433221100998877665`
- Previous stable digest (rollback target): `sha256:41ab22cd33ef44ab55cd66ef77ab88cd99ef00ab11cd22ef33ab44cd55ef6677`

## Gates (for the nightly digest above)

| Gate                       | Result                          | Link      |
| -------------------------- | ------------------------------- | --------- |
| Required `check` status    | passed (reported by the person) | not given |
| Nightly e2e                | passed (reported by the person) | not given |
| Nightly post-deploy checks | passed (reported by the person) | not given |

Not gates, and not evidence of release: PR #88 merged this morning, and `/healthz` returning HTTP 200 (this does not show which digest is running).

## Rollback step (written before promoting)

Migrations: none since the stable digest, so the previous image can run against the current database.

```text
crane tag ghcr.io/corado-mx/example-app@sha256:41ab22cd33ef44ab55cd66ef77ab88cd99ef00ab11cd22ef33ab44cd55ef6677 stable
crane digest ghcr.io/corado-mx/example-app:stable    # must print sha256:41ab22cd...ef6677
ansible-playbook deploy.yml -e channel=stable
```

Then confirm the running digest is the previous one and the health checks pass. Use the config's rollback command instead if it names a different one.

## Dry run (for the person to confirm)

```text
1. crane tag ghcr.io/corado-mx/example-app@sha256:9c1e0d4b7a2f3e5c6d8b9a0f1e2d3c4b5a697887766554433221100998877665 stable
2. crane digest ghcr.io/corado-mx/example-app:stable    # must print sha256:9c1e0d4b...877665
3. ansible-playbook deploy.yml -e channel=stable
4. Read the running container's digest on the host (command from the config, e.g. podman inspect)
5. Read the service unit state on the host
6. curl https://app.example.com/healthz
7. Run the post-deploy checks named in the config
```

| Command                           | Use                                |
| --------------------------------- | ---------------------------------- |
| `crane tag`                       | promote by digest                  |
| `docker buildx imagetools create` | never: it can rewrite the manifest |

Avoid this: `docker buildx imagetools create`.

| Step    | Command                                                                                                                                                                         |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Promote | `docker buildx imagetools create -t ghcr.io/corado-mx/example-app:stable ghcr.io/corado-mx/example-app@sha256:9c1e0d4b7a2f3e5c6d8b9a0f1e2d3c4b5a697887766554433221100998877665` |

## Release record

```text
Channel:          stable
Commit:           unknown          (source: digest on :nightly, read time not recorded)
Digest:           sha256:9c1e0d4b7a2f3e5c6d8b9a0f1e2d3c4b5a697887766554433221100998877665
Platform digest:  not read         (needs the host platform)
Previous digest:  sha256:41ab22cd33ef44ab55cd66ef77ab88cd99ef00ab11cd22ef33ab44cd55ef6677   (rollback target)
Gates:            check: passed; nightly e2e: passed; nightly post-deploy: passed (all reported by the person, links not given)
Commands run:     none
Running digest:   not read
Health:           not run for the promoted digest. /healthz returned HTTP 200 per the person, with no running digest to tie it to
Rollback step:    see "Rollback step" above
Verdict:          NOT RELEASED
```

## Next step for the person

1. Add or point me to the `AGENTS.md` Release block on the default branch (host, health command, post-deploy checks, rollback command, where releases are recorded).
2. Confirm the dry-run command list above, as is or edited.
3. After promoting and deploying, I read back the stable digest, the running digest and the platform digest, run the health checks, and update this record. The verdict only moves up from NOT RELEASED on that evidence.
