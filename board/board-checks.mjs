// The board's GitHub checks and watcher health as the page reads them (domain.mjs buildBoard's checks, with-hub.mjs withHub).

// A page's GitHub check request reads pending until a check lands or GITHUB_GIVE_UP passes; checksOf names it pending or landed
// and this, read each time since the shared build is cached, gives a pending one up.
const GITHUB_GIVE_UP = 5 * 60000;
export const requestedAt = (requested, now) => (requested?.state === 'pending' && now - Date.parse(requested.at) > GITHUB_GIVE_UP ? { ...requested, state: 'gave-up' } : requested);

// checked is data/checked.json {at, every (minutes), idle?}
// (docs/adr/2026-10-29-1639-the-board-shows-github-checks-and-watcher-health.md).
export function checksOf({ checked, events = [] }, now) {
  const every = Number(checked?.every) || 30;
  const idle = Boolean(checked?.idle);
  // The newest check-github a page sent; the daily wake's and auto-merge's carry a reason and aren't requests. It is
  // answered once a check lands at or after it (data/checked.json at).
  const request = events.filter((e) => e.kind === 'check-github' && !e.data?.reason).pop();
  const requested = request ? { at: request.ts, state: checked?.at && Date.parse(checked.at) >= Date.parse(request.ts) ? 'landed' : 'pending' } : null;
  return {
    at: checked?.at || null, every: idle ? null : every, idle, late: !idle && Boolean(checked?.at) && now - Date.parse(checked.at) > 2 * every * 60000,
    requested,
  };
}
