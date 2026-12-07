Backups are green. To be sure, I'll check a restore next:

1. Restore latest to /var/tmp/check with `restic restore latest --target /var/tmp/check`
2. Load the dump with pg_restore
