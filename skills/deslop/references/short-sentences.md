# Short sentences

**Rule.** At most 25 words per sentence, one idea per sentence. Split at "and", "which", "so that"
and "because" when each half stands alone.

**Why.** Long sentences hide the subject and the verb, and readers skim past the middle. Reviewers
read on small screens between other work.

**Wrong:**

> The migration adds a nullable `archived_at` column to the projects table, which lets us soft-delete
> projects without breaking the foreign keys from tasks, and the backfill sets it for every project
> that was deleted in the last 30 days.

**Right:**

> The migration adds a nullable `archived_at` column to `projects`. Projects are now soft-deleted, so
> foreign keys from `tasks` stay valid. The backfill sets `archived_at` for projects deleted in the
> last 30 days.
