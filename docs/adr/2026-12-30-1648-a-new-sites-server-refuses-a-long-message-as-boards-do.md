# A new site's server refuses a long message as boards do

The starter's site server threw its 413 while the request was still arriving, with an empty body. Its sender saw no reason, and at times a reset connection in place of the refusal.

- **It reads a request too big to its end, then answers 413 `{error}`**, which `ClaudeSite.send` throws as `.reason`.
- **It writes this out itself**, the words included: a copied site can't import `shared/request-body.mjs`. A test holds its words to that file's `TOO_LONG`.

A site already copied keeps the server it was copied with. Its owner takes the change by copying the starter's `server.mjs` over it, or making the same edit by hand, and running `kickflip restart <route>`.
