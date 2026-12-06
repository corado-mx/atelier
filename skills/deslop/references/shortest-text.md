# The shortest text that says everything

**Rule.** After the draft passes the check, cut every sentence the reader does not need: background
they already have, the steps you took to find the answer, and anything the diff, the ticket or a link
already shows. Keep every fact they need to decide or act.

**Why.** Each extra sentence lowers the chance that the one that matters gets read. A reply in a
thread has a reader who knows the context; rebuilding it buries the decision.

**Wrong:**

> I looked into the flaky login test. After checking the CI logs and running it locally 20 times, I
> found that it fails when the redirect happens before the session cookie is set, which started when
> we moved the cookie to SameSite=Strict. So I added a wait for the cookie before the redirect.

**Right:**

> Fixed: the test now waits for the session cookie before following the redirect. The flake started
> with the SameSite=Strict change.
