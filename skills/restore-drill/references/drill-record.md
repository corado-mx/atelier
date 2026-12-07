# The drill record

> Adapted from magnus919/agent-skills `restic/templates/restore-drill.md` at commit `987cb93` (MIT,
> Copyright (c) 2026 Magnus Hedemark): fields turned into lines the checker reads, timings, row
> counts and the NOT RUN result added. Credit in `NOTICE.md`.

A drill without a record proves nothing to the next person. The checker reads the field lines
below, so keep each field on one line, as `- Field: value`.

## Why

- A backup exit code is not recovery evidence; a restore with measured results is.
- A record that says PASSED for a plan nobody ran is worse than no record: people stop drilling.
- The next drill needs this one's snapshot, method and gaps to test something different.

## Wrong

```markdown
Restore drill: done, everything looks fine. Next one next quarter.
```

## Right

````markdown
# Restore drill 2027-01, web1

- Date: 2027-01-12
- Operator: <person who ran it>
- Snapshot: 4f2a9c1e (2027-01-12 02:41, host web1, tags nightly)
- Target: /var/tmp/restore-drill-2027-01-12
- Duration: restore 1840 s, verify included; pg_restore 212 s; total 2101 s against a 3 h target
- Compare: 41 812 files and 7.9 GiB match restore-size; 20 sampled sha256 match; app.invoice 90 114 and app.customer 3 207 rows equal the counts the backup job logged
- Result: PASSED
- Gaps: none
- Next drill: 2027-04-12

## Commands

Every command as run, in the shapes the skill's Steps list:

```sh
T=/var/tmp/restore-drill-2027-01-12
mkdir -m 0700 "$T"
time bws run --project-id 0b7e5a52 -- 'restic restore 4f2a9c1e --target /var/tmp/restore-drill-2027-01-12 --verify'
find "$T" -type f | wc -l
rm -rf -- "$T"
```

## Notes

(errors, warnings, what to test differently next time, tracker issue for any gap)
````

| Field         | Holds                                                                         |
| ------------- | ----------------------------------------------------------------------------- |
| `Date:`       | The day the drill ran, or was planned, as `YYYY-MM-DD`                        |
| `Snapshot:`   | The short ID, time, host and tags; `(filled on the run)` in a plan            |
| `Target:`     | The scratch folder, `/var/tmp/restore-drill-<x>`                              |
| `Duration:`   | Seconds per step and the total, against the recovery target                   |
| `Compare:`    | What was compared and how: file counts, checksums, row counts, and the source |
| `Result:`     | `PASSED`, `FAILED`, `PARTIAL` (with the skipped step) or `NOT RUN`            |
| `Next drill:` | A date after `Date:`                                                          |
