# Every app ships a library, a service and a typed client

One Python app has three faces, built from one repository:

| Face    | What it is                                                                                            | Rule                                                                                |
| ------- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Library | Domain and ports in `src/<import_name>/`, importable by other code                                    | Nothing runs at import: no I/O, no logging setup, no environment reads              |
| Service | An HTTP adapter; its validating models produce the OpenAPI document                                   | The document is committed, and a test fails when the app's document differs from it |
| Client  | A typed package generated from that document, for Python and, with openapi-typescript, for TypeScript | Generated, never edited; CI regenerates it and fails on a diff                      |

The app's CLI is built on the client, not on the library, so it uses the same contract as every
other caller.

## Why

- Other code reuses the domain without starting a server.
- Callers in any language get types that match the service, from the one document.
- A committed document makes every API change visible in review, and `api-contract`'s
  breaking-change check runs on it.

## Wrong

```text
app/
  main.py        routes, domain rules and database calls in one module
  client.py      a hand-written client that drifts from the routes
```

## Right

```text
src/invoice_numbers/          library: domain, ports, use cases
src/invoice_numbers_http/     service: the HTTP adapter and its models
openapi.json                  committed; a functional test compares it with the app's document
clients/python/               generated client package, its own pyproject.toml
```

Generate the client with openapi-python-client as a pinned dev dependency, with
`--fail-on-warning`:

```sh
uv run openapi-python-client generate --path openapi.json --meta uv --fail-on-warning --overwrite --output-path clients/python
```

openapi-python-client and FastAPI are pre-1.0: pin them exactly and review each update. Which web
framework an app uses is the owner's call.
