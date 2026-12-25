// docs/adr/2026-12-02-0700-one-send-applies-once-even-when-two-copies-arrive-together.md
// The send ids a board server is recording now. → hold(id): waits while another copy of id is being recorded, then holds
// it, answering the function that lets it go; an id of null holds nothing.
export function sendHolds() {
  /** @type {Map<string, Promise<void>>} */
  const held = new Map();
  return async (id) => {
    if (!id) return () => {};
    while (held.has(id)) await held.get(id);
    let done;
    held.set(id, new Promise((resolve) => { done = resolve; }));
    return () => { held.delete(id); done(); };
  };
}
