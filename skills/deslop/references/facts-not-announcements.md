# Facts, not announcements

**Rule.** Each sentence states a fact the reader can check or act on. Cut sentences that announce,
praise or frame the content instead of giving it.

**Why.** An announcement ("This PR introduces a comprehensive solution") costs the reader time and
tells them nothing. Words like "robust", "seamless" and "comprehensive" claim a quality without
showing it, and readers learn to skip them.

**Wrong:**

> This PR introduces a robust and comprehensive retry mechanism that seamlessly enhances the
> reliability of our API client.

**Right:**

> The API client retries failed requests 3 times, waiting 1, 2 and 4 seconds. Timeouts and 5xx
> responses retry; 4xx responses do not.

Replace the adjective with the fact behind it. If you cannot name the fact, delete the sentence.
