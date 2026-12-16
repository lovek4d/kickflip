# A push is cut only to the push service's limit

[A list on the board shows every entry](2026-12-15-1720-a-list-on-the-board-shows-every-entry.md) allows a cut only for a format with a hard limit the board doesn't set, and a push is one. The prompt push cut its title and detail at lengths of its own and counted its further questions as "(+N more)".

- A push is built whole: a prompt's push asks its first question in the title, and its body has that question's options, then a line for each further question with its own.
- `hub/push.mjs` cuts it, for every kind of push, only when its JSON runs past `PUSH_PAYLOAD_LIMIT`: 3993 bytes, the 4096-byte body a push service must accept (RFC 8030 section 7.2) less what encryption adds. The body is cut first, then the title, each ending "…".
- The phone may still fold or shorten what it draws; that is the notification's own format, not a cut the board makes.
- On the board itself the one-line rows that cut with a CSS ellipsis (hub view rows, sidebar rows, the pane's glance rows, a task link's hover title, the reader's ref, the header title and its filter line) wrap instead.
- A phone's header is its bottom bar, and sheets sit above it at `--app-bottom`. A name that wraps makes that bar taller, so the board measures it (`--bar-h`) and `--app-bottom` follows.
