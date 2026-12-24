// The owner's Start on an ask, read from the event log.

// docs/adr/2026-11-17-0543-a-quick-ask-is-triaged-into-staging.md: whether ask id came with the owner's Start, the
// New task sheet's (quick) or one tapped on its New card, which item triage turns into staging. A Slack @kickflip
// discusses first, Start or not (docs/adr/2026-11-15-0130-an-at-kickflip-in-a-slack-dm-is-filed-as-a-routed-ask.md).
export function implementAsk(events, id) {
  const ask = events.find((e) => e.kind === 'ask' && e.id === id);
  if (!ask || ask.data?.routed?.via === 'slack') return false;
  return ask.data?.quick === true || events.some((e) => e.kind === 'item-message' && e.data?.key === `ask:${id}` && e.data?.intent === 'build');
}

// [A new ask has a Start while it waits](../docs/adr/2026-12-23-2347-a-new-ask-has-a-start-while-it-waits.md): what a New
// ask's row reads of its Start, {start} whether it was given; {} for a Slack message, whose row has no Start.
export const startOf = (events, id) => (events.some((e) => e.kind === 'ask' && e.id === id && e.data?.routed?.via === 'slack') ? {} : { start: implementAsk(events, id) });
