# ping-server

A small HTTP server that answers `GET /ping` with `pong`.

## Run

```sh
bun src/server.js
```

The server listens on port 8080 unless the `PORT` environment variable is set.
