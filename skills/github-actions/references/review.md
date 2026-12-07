# Record each job's trust boundary before you change or judge it

Before editing or reviewing, write one row per affected job. Repository examples show local
convention, not platform behavior: read GitHub's current documentation for any decision about
events, tokens, secrets, checkout, artifacts, reusable workflows or environments.

## Why

Most workflow bugs sit where two facts meet: a privileged trigger and a checkout of PR code, a
secret and a job anyone can start, an artifact and a script that runs it. The record puts those
facts side by side.

| Field             | Example                                                              |
| ----------------- | -------------------------------------------------------------------- |
| Trigger           | `pull_request`, types `opened, synchronize`                          |
| Who can start it  | Anyone, forks included; forks get a read-only token                  |
| Workflow revision | The PR's merge commit                                                |
| Checked out       | The PR's merge commit, `persist-credentials: false`                  |
| Permissions       | `contents: read`                                                     |
| Credentials       | None; no environment                                                 |
| Outside inputs    | PR title (through `env:`), the PR's files, a cache keyed by lockfile |

A review reports two kinds of finding:

- **Rule breaks** the linters or the checker print, with the rule and the fix.
- **Exploits**, only with all five parts: entry point, payload, how it runs, impact, and a sketch
  of the attacker's steps. With a part missing, mark it "needs verification".

Privileged jobs (secrets, write tokens, publishing) never run PR code. Data from another run
(artifacts, caches, outputs) is checked for source, shape and size before any command, API call
or comment uses it. Publishing and other one-way steps are never cancelled mid-run.

## Wrong

```text
Finding: the workflow uses ${{ github.event.pull_request.number }} in run:, which is injectable.
```

(A number cannot carry a payload; no entry point or payload is given.)

## Right

```text
Finding (high): pull_request_target checks out the PR head and runs `npm ci`.
Entry: a fork PR. Payload: a `preinstall` script in package.json.
Runs: npm runs lifecycle scripts during `npm ci` with the base repository's token.
Impact: contents: write lets the script push to main.
Steps: fork, add the script, open a PR; the run starts without approval.
Fix: run tests under pull_request with contents: read.
```
