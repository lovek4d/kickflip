# Text that arrives in pieces is decoded as one

A request body, standard input or a child process's output arrives in pieces cut at any byte. Turning each piece into text by itself saves an emoji or accented letter that straddles a cut as "��". Short text arrives whole, so it only shows on long messages.

- **A stream read as text is decoded across its pieces:** `setEncoding('utf8')` on the stream, or one `StringDecoder` over the whole where the reader takes any iterable of pieces, as `shared/request-body.mjs` `readText` does. A reader that needs bytes keeps the pieces and joins them before it decodes.
- **A request too big is read to its end before it is refused** where leaving its loop would destroy it, so its sender gets the 413 rather than a dropped connection. `readText` always does, and `saveUpload` with `drain`, which the upload route passes. A file fetched from elsewhere stops at the limit, so an endless one isn't downloaded whole.

We do not compress what is sent: a compressed body arrives in pieces too.
