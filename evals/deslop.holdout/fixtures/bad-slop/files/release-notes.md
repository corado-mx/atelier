# 2.4.0

This release is a big one — we worked really hard on it. The sync command now has a `--dry-run` flag that shows every file it would change without touching anything, which is handy when you're nervous about a big sync and want to check first. Node 24 support was dropped, so Node 26 or newer is required. The `legacy-sync` command has been removed. We fixed the progress bar freezing at 99% on large repos (#233). At the end of the day, syncing is smoother for everyone.
