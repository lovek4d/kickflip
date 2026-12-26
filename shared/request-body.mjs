// [A failed send retries by itself, and an X takes it back](../docs/adr/2026-12-26-1045-a-failed-send-retries-by-itself-and-an-x-takes-it-back.md)
export const TOO_LONG = 'This is too long to send. Make it shorter and send it again.';

// A request's body as text, for a board server and the hub. Past limit characters it keeps none of it and reads the rest
// before it throws a 413: leaving the loop early destroys the request, so its sender sees a dropped connection, never the
// refusal, and tries again for ever. Node's requestTimeout ends a body that never does.
/** @param {AsyncIterable<any>} req @param {number} limit */
export async function readText(req, limit) {
  let body = '';
  let over = false;
  for await (const chunk of req) {
    if (over) continue;
    body += chunk;
    if (body.length > limit) { over = true; body = ''; }
  }
  if (over) throw Object.assign(new Error(TOO_LONG), { status: 413 });
  return body;
}
