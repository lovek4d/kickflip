// One DevTools protocol connection over a WebSocket, to a page or to the browser itself (chrome.mjs, chrome-state.mjs).
export class UnansweredError extends Error {}
export class ClosedError extends Error {}

// → {send(method, params, limit), on(listener) → off, closed() → {code, at} or null, close()} once url is open, which it
// has limit ms to be. A call rejects with UnansweredError once limit passes, and with ClosedError as soon as the
// connection closes under it, or at once on one that has closed. A close that close() asked for, or one expected()
// answers true to, leaves its calls as they are: their caller is done with them.
export async function connect(url, limit, expected = () => false) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { reject(new UnansweredError(`no connection within ${limit}ms`)); ws.close(); }, limit);
    ws.onopen = () => { clearTimeout(timer); resolve(undefined); };
    ws.onerror = () => { clearTimeout(timer); reject(new Error('could not connect')); };
  });
  let id = 0;
  let closed = null;
  let closing = false;
  const waiting = new Map();
  const listeners = [];
  const lost = (method, params) => new ClosedError(`Chrome's DevTools connection closed (code ${closed.code}) before it answered ${method}: ${JSON.stringify(params)}`);
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) waiting.get(m.id)?.answer(m);
    else listeners.forEach((fn) => fn(m));
  };
  ws.onclose = ({ code }) => {
    closed = { code, at: new Date() };
    if (!closing && !expected()) for (const call of [...waiting.values()]) call.lose();
  };
  const send = (method, params = {}, within = limit) => new Promise((resolve, reject) => {
    if (closed && !closing && !expected()) { reject(lost(method, params)); return; }
    const n = ++id;
    const settle = () => { clearTimeout(timer); waiting.delete(n); };
    // Unref'd: a call still unanswered once the connection is closed keeps no process open.
    const timer = setTimeout(() => { settle(); reject(new UnansweredError(`Chrome did not answer ${method} within ${within}ms: ${JSON.stringify(params)}`)); }, within).unref();
    waiting.set(n, {
      answer: (m) => { settle(); if (m.error) reject(new Error(m.error.message)); else resolve(m.result); },
      lose: () => { settle(); reject(lost(method, params)); },
    });
    ws.send(JSON.stringify({ id: n, method, params }));
  });
  return {
    send,
    on: (fn) => { listeners.push(fn); return () => listeners.splice(listeners.indexOf(fn), 1); },
    closed: () => closed,
    close: () => { closing = true; ws.close(); },
  };
}
