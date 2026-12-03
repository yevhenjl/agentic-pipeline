---
status: proposed
---

# Web origin is the only public entry; identity is a cookie translated to a header at the relay

The browser talks only to the web app's origin. The alerts API listens on loopback, and the web app relays `/api/alerts/**` to it. The mock identity lives in an httpOnly `SameSite=Lax` cookie `uid` that a server-side sign-in form sets. On every relayed request the web app sets `X-User-Id` from the cookie and drops any `X-User-Id` the browser sent. The alerts API reads `X-User-Id` in one guard, and nowhere else. A browser cannot attach custom headers to an SSE request, and with a header the browser could pick a different identity per request. A cookie also keeps every request same-origin: no CORS, and the stream works with the browser's credentials. With the API on loopback, the header is only as trustworthy as the host. That is accepted for the sandbox, and the guard is the single place where real authentication replaces it.

## Considered Options

- Browser sends `X-User-Id` directly to a public alerts API: impossible for the stream, and lets any page script choose an identity per request.
- Identity in a query parameter for the stream: leaks into logs and history, and a second identity channel to keep consistent.
- Public alerts API with CORS: two origins, credentials and preflight to manage, and the API's test-only endpoint would become reachable.

## Consequences

- Every endpoint needs a relay route in the web app, with its own timeouts and error mapping (`502` / `504`), and the stream relay must not buffer.
- Anyone who can reach the alerts API's port directly can impersonate any user. This is acceptable only while it listens on loopback and authentication is a stub (`threat-model.md`).
- Moving to real authentication changes the cookie's content and the guard; the routes and the relay stay as they are.
- Several API instances behind the relay are discussed in the plan's "Scaling notes".
