# A list or a table for several items

**Rule.** Three or more parallel items go in a bulleted list. Items with the same attributes go in a
table. Keep prose for one or two items.

**Why.** A reader scans a list in one look and can tick items off. The same items in a sentence must
be read in full and re-parsed to compare.

**Wrong:**

> This change updates the client to retry, the server to return `Retry-After`, the worker to back off
> on 429s, and the docs to describe the new limits.

**Right:**

> - Client: retries failed requests.
> - Server: returns `Retry-After` on 429 and 503.
> - Worker: backs off on 429.
> - Docs: describe the new limits.
