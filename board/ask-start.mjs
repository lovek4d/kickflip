// The owner's Start on an ask. Its card's go-ahead (go-ahead.mjs) says whether it has one, stored as the ask is filed
// (implement-on-record.mjs takeStart) or as its Start is tapped (ask-tap.mjs startAsk), and item triage stages by it.

// Whether ask event e came from a Slack @kickflip, which discusses first, Start or not
// (docs/adr/2026-11-15-0130-an-at-kickflip-in-a-slack-dm-is-filed-as-a-routed-ask.md).
export const discussesFirst = (e) => e?.data?.routed?.via === 'slack';

// Whether the event log says ask id was sent with Start (quick) or had it tapped while it was New: what refuses to file
// it as anything but its own card (cards.mjs), and what the go-ahead of an ask from before it was stored is read from
// (migrations.mjs).
export function implementAsk(events, id) {
  const ask = events.find((e) => e.kind === 'ask' && e.id === id);
  if (!ask || discussesFirst(ask)) return false;
  return ask.data?.quick === true || events.some((e) => e.kind === 'item-message' && e.data?.key === `ask:${id}` && e.data?.intent === 'build');
}

// [A new ask has a Start while it waits](../docs/adr/2026-12-23-2347-a-new-ask-has-a-start-while-it-waits.md): what a New
// ask's row reads of its Start, {start} whether its card has its go-ahead; {} for a Slack message, whose row has no Start.
export const startOf = (events, id, goAhead) => (discussesFirst(events.find((e) => e.kind === 'ask' && e.id === id)) ? {} : { start: Boolean(goAhead) });
