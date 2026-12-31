// The board's GitHub checks as the page reads them (domain.mjs buildBoard's checks).

// checked is data/checked.json {at, every (minutes), idle?}
// (docs/adr/2026-10-29-1639-the-board-shows-github-checks-and-watcher-health.md).
export function checksOf({ checked }, now) {
  const every = Number(checked?.every) || 30;
  const idle = Boolean(checked?.idle);
  return { at: checked?.at || null, every: idle ? null : every, idle, late: !idle && Boolean(checked?.at) && now - Date.parse(checked.at) > 2 * every * 60000 };
}
