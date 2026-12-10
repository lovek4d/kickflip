// docs/adr/2026-12-10-1100-a-card-marked-working-reads-working-until-the-next-write-or-an-hour.md
// A card's working mark (data/card-working.json, item set --working) as buildBoard gives it, {text, since, until}:
// held until an hour after the orchestrator's last write on the card, the mark or a later command (actedOn), so a
// crashed session can't hold it. Its thread line or notes delete the mark itself (commands.mjs ENDS_WORKING).
const WORKING_MARK_MS = 60 * 60000;
export const workingMarkOf = (mark, actedAt) => ({ text: mark.text, since: mark.at,
  until: new Date(Math.max(Date.parse(mark.at), Date.parse(actedAt || mark.at)) + WORKING_MARK_MS).toISOString() });
// withHub reads each mark against the clock: a held one makes its card read working… with its text where thinking
// reads (working, workingSince, workingWord), over any thinking; one past its hour is gone.
export function markHeld(it, now) {
  if (!it.workingMark) return it;
  if (Date.parse(it.workingMark.until) <= now) { const { workingMark, ...rest } = it; return rest; }
  return { ...it, working: true, workingSince: it.workingMark.since, workingWord: `working… ${it.workingMark.text}` };
}
