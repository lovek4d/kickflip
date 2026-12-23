// A card's prototypes as the board reads them: its rounds, the questions whose url opens a prototype page with ?q= and
// offers its takes as their pick, and the prototypes shown on its thread, one take each with nothing to pick
// (docs/adr/2026-12-22-1902-a-prototype-shows-the-product-and-picking-is-a-layer-on-top.md).

// A question's url on a prototype page that picks: ?q=, which question add requires of every one but the bare page of a
// prototype shown on its card, which it only links (prototypes.mjs checkPrototype).
export const PICK_URL = /(^|\/)prototype-[\w-]+\.html\?([^#]*&)?q=/;
// The thread line of a prototype shown on its card (prototypes.mjs showPrototype).
export const PROTOTYPE_LINE = 'prototype';

// docs/adr/2026-11-03-0504-a-prototype-pick-is-the-builds-go.md
// Whether an answer choosing choice on question q (an owner.json item) is a card's prototype answer that picks none of
// its takes, the owner having cleared the pick to leave only a note.
export const picksNoTake = (q, choice) => /^item:/.test(q.topic || '') && PICK_URL.test(q.url || '') && !(q.options || []).some((o) => o.id === choice);
// Whether an answer choosing choice on question q is a card's prototype answer that picks one of its takes.
export const picksTake = (q, choice) => /^item:/.test(q.topic || '') && PICK_URL.test(q.url || '') && (q.options || []).some((o) => o.id === choice);

// docs/adr/2026-11-02-1332-a-prototype-round-ends-with-a-one-take-confirm.md
// The prototype round a question belongs to: owner.json's `round`, set by `question add` with `round_of` and on a
// confirm an earlier board opened, else 1 for a question that picks on a prototype page and 0 for any other.
export const roundOf = (q) => q.round ?? (PICK_URL.test(q.url || '') ? 1 : 0);
// docs/adr/2026-11-03-0504-a-prototype-pick-is-the-builds-go.md
// The answer that settles round n among a topic's questions (ownerQuestion views): the newest of any answer to a
// confirm an earlier board opened and a question's last answer when it picks one of its takes, its note being the
// build's guidance; undefined while none has.
export function roundSettledBy(qs, n) {
  const settles = (q, a) => q.confirm_of || (q.options || []).some((o) => o.id === a.choice);
  return qs.filter((q) => roundOf(q) === n && q.answers.length).map((q) => [q, q.answers.at(-1)])
    .filter(([q, a]) => settles(q, a)).map(([, a]) => a)
    .sort((x, y) => String(x.ts).localeCompare(String(y.ts))).at(-1);
}
// A topic's latest round: making while a question in it has a request and no later round has arrived, closed once an
// answer settles it, back while one of its questions is unresolved, else none.
export function roundState(qs) {
  const req = qs.find((q) => q.request?.kind === 'prototype-request' && !qs.some((x) => roundOf(x) > roundOf(q)));
  if (req) return { n: roundOf(req) + 1, state: 'making' };
  const n = Math.max(0, ...qs.map(roundOf));
  if (!n) return null;
  const settled = roundSettledBy(qs, n);
  if (settled) return { n, state: 'closed', take: settled.choice };
  return qs.some((q) => roundOf(q) === n && q.state !== 'resolved') ? { n, state: 'back' } : null;
}

// docs/adr/2026-11-07-0300-prototypes-have-their-own-button-and-viewer.md
// A card's prototypes, for the viewer's list (prototype-switcher.js, ui-questions.js roundPill): each of its questions
// (ownerQuestion views) that picks on a prototype page, {n, q, url, confirm, state, at}, and each prototype shown on its
// thread (lines), {url, shown, title, at}, oldest first; open while a question waits on the owner's pick. null when it
// has none.
export function prototypesOf(qs, lines = []) {
  const rounds = qs.filter((q) => PICK_URL.test(q.url || '')).map((q) => ({ n: roundOf(q), q: q.id, url: q.url, confirm: Boolean(q.confirm_of), state: q.state, at: q.asked_at }));
  const shown = lines.filter((m) => m.kind === PROTOTYPE_LINE).map((m) => ({ url: m.link, shown: true, title: m.text, at: m.ts }));
  const all = [...rounds, ...shown].sort((a, b) => String(a.at ?? '').localeCompare(String(b.at ?? '')) || (a.n ?? 0) - (b.n ?? 0));
  return all.length ? { open: rounds.some((r) => r.state === 'open'), rounds: all } : null;
}
