// [The owner's confirmed tap sends a recommended reply](../docs/adr/2026-12-14-1830-the-owners-confirmed-tap-sends-a-recommended-reply.md)
// A recommended reply's thread line carries {id, source, url}; its state lives on the card's recommendation
// (recommend.mjs), so the line's footer reads it from there each build.

// Where a stored recommendation r stands, as its line's footer draws it: open, with who wrote the message it answers;
// sending, while the hub's Slack queue holds it; sent, with when and the post's link; failed; unsure, when GitHub never
// said whether it took it; gone once cleared, dismissed or replaced by a newer one, which the board never sent.
const stateOf = (r) => (!r ? { state: 'gone' }
  : r.sent ? { state: 'sent', sent: r.sent }
  : r.sending ? { state: 'sending' }
  : r.failed ? { state: r.unsure ? 'unsure' : 'failed' }
  : { state: 'open', ...(r.by ? { by: r.by } : {}) });

// lines with each recommend line's recommend carrying its state from recommends, the card's stored recommendations.
export const recommendStates = (lines, recommends = []) => lines.map((m) => (m.recommend
  ? { ...m, recommend: { ...m.recommend, ...stateOf(recommends.find((r) => r.id === m.recommend.id)) } }
  : m));
