# Push changes with server-sent events

The server sends one event per change over one SSE stream. The client applies each event to the
TanStack Query cache. Nothing polls.

## Why

Polling costs a request per screen per interval and still shows data up to one interval old. An
event stream costs one open connection and shows a change as soon as it is committed. The browser's
`EventSource` reconnects by itself after a network error and tells the server the last event it saw,
so a short event log on the server closes the gap.

## The event

```ts
/** One change, as the server sends it in the `data:` line of an event named `change`. */
export const changeEvent = z.object({
  entity: z.enum(['issue', 'project']),
  key: z.string(), // the record's id
  op: z.enum(['upsert', 'delete']),
  row: z.looseObject({ id: z.string(), version: z.number() }).optional(), // the full row, if any
  version: z.number(), // the row's version after the change
});
export type ChangeEvent = z.infer<typeof changeEvent>;
```

The SSE `id:` field carries the event's place in the server's order; the client reads it as
`message.lastEventId`. Parse every event with the schema instead of asserting its type: a malformed
event then fails loudly in one place, and no type assertion is needed.

A full row makes the sender's own echo harmless: applying it again changes nothing.

## Apply it

| The event                                | The client                                                               |
| ---------------------------------------- | ------------------------------------------------------------------------ |
| Has a full row, and the record is cached | `setQueryData`, but only when `row.version` is newer than the cached one |
| Creates or deletes a record              | `invalidateQueries` on the lists of that entity                          |
| Touches lists, counts, sorts or filters  | `invalidateQueries`; only screens in use refetch                         |
| Is `reset`                               | `invalidateQueries()` with no key: the gap was too old to replay         |

Batch close events: collect the keys to invalidate and send one call per key per animation frame.

Wrong: overwrite whatever is cached, and patch the list by hand.

```ts
source.onmessage = (message) => {
  const event = JSON.parse(message.data);
  client.setQueryData(issueKeys.detail(event.key), event.row); // an older event wins
  client.setQueryData<Issue[]>(issueKeys.list(), (rows = []) => [...rows, event.row]); // wrong sort, duplicates
};
```

Right: keep the newer version, invalidate the rest.

```ts
type Versioned = { id: string; version: number };

export function applyChange(client: QueryClient, event: ChangeEvent): void {
  const detail = keysFor(event.entity).detail(event.key);
  const row = event.row;
  if (row !== undefined) {
    client.setQueryData<Versioned>(detail, (old) =>
      old !== undefined && row.version > old.version ? row : old,
    );
  }
  if (event.op === 'delete') client.removeQueries({ queryKey: detail });
  queueInvalidate(keysFor(event.entity).lists());
}
```

## Connect and reconnect

| Fact (WHATWG HTML, server-sent events)                                                    | So                                                                                            |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| After a network error the browser reconnects and sends the last `id:` as `Last-Event-ID`  | The server keeps a short event log and replays every newer event                              |
| When the id is older than the log, replay is impossible                                   | The server sends `event: reset`; the client invalidates everything                            |
| After a non-200 status (401, 503) or a wrong `Content-Type`, `EventSource` stops for good | On `error` with `readyState === EventSource.CLOSED`, the app reconnects with backoff          |
| A new `EventSource` does not send `Last-Event-ID`                                         | The app passes the last id itself, as `?lastEventId=`, and the server reads either            |
| `EventSource` cannot set headers                                                          | Auth is the session cookie (`withCredentials: true` across origins), never a token in the URL |
| Proxies close a quiet connection                                                          | The server sends a `:` comment line about every 15 s                                          |
| Each tab holds one connection, and HTTP/1.1 allows about six per host                     | Serve the stream over HTTP/2, or share one stream between tabs                                |

Wrong: rely on the browser to retry. After one 503 the stream is closed and the screen goes stale
with no sign.

```ts
const source = new EventSource('/api/events');
source.addEventListener('change', (m) =>
  applyChange(client, changeEvent.parse(JSON.parse(m.data))),
);
```

Right: reconnect after a refused connection, with backoff, from the last id.

```ts
export function connectChanges(client: QueryClient, url = '/api/events'): () => void {
  let source: EventSource | undefined;
  let lastId = '';
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const open = () => {
    const query = lastId === '' ? '' : `?lastEventId=${encodeURIComponent(lastId)}`;
    source = new EventSource(`${url}${query}`, { withCredentials: true });
    source.onopen = () => (attempt = 0);
    source.addEventListener('change', (message) => {
      lastId = message.lastEventId;
      applyChange(client, changeEvent.parse(JSON.parse(message.data)));
    });
    source.addEventListener('reset', () => void client.invalidateQueries());
    source.onerror = () => {
      if (source?.readyState !== EventSource.CLOSED) return; // the browser retries this one
      timer = setTimeout(open, Math.min(30_000, 1_000 * 2 ** attempt++));
    };
  };
  open();
  return () => {
    clearTimeout(timer);
    source?.close();
  };
}
```

When the session has expired, the reconnect keeps failing: check the session once after a few
attempts and send the user to sign-in on a 401.

## Defaults

Keep `staleTime` near 60 s, not `Infinity`. If the stream breaks in a way nobody notices, the next
visit to a screen still refetches.
