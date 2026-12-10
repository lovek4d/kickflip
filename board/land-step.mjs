// docs/adr/2026-11-14-0725-one-land-step-decides-a-verified-cards-land.md
// docs/adr/2026-11-14-0031-a-land-step-reads-landables-skips.md
// The one next step of a verified card's land: runs.mjs launchLanders acts on it, and the card's status line
// and the orchestrator's waits line print it (domain.mjs landOf), so no line promises a launch the server won't make. verified is the
// verification the card waits to land, entry its data/landers.json entry {verified, pid, log, relaunched, handedBack}
// (relaunched counts the launches after the first for that verification), alive whether the entry's process lives,
// held the words for what holds the server's launches of its kind now (shared/usage-gate.mjs launchHeldWords) or null,
// and limited whether the entry's run ended on the usage limit, which spends no relaunch. skip is what runs.mjs
// landable skips the card for, as domain.mjs landSkipOf gives it with what blocks the card, or null: {step: 'worktree-gone'},
// {step: 'blocked', blocked: blockWordsOf's words}, {step: 'resuming'} (its build waits on the board to resume its
// builder, after a failed land or the orchestrator's builder resume) or {step: 'asking'} (a question on it is open).
// running: the lander launched for this verification lives. fault: a relaunched lander exited without landing too, or
// the server already said so (handedBack). A skip: no lander launches while it stands. held: the launch waits for the
// hold to clear. launch: the first launch for a verification resumes the card's builder, a relaunch takes a fresh
// lander (fresh).
// → {step, relaunched, fresh?, held?, blocked?}, relaunched the count the entry records with a launch now.
export function landStep({ verified, entry, alive = false, held = null, limited = false, skip = null }) {
  const again = Boolean(entry) && entry.verified === verified;
  const count = again ? entry.relaunched ?? 0 : 0;
  if (again && alive) return { step: 'running', relaunched: count };
  // A block on the task ends a fault: the fix it waits on is the step.
  if (skip?.step === 'blocked') return { ...skip, relaunched: count };
  if (again && (entry.handedBack || (count > 0 && !limited))) return { step: 'fault', relaunched: count };
  if (skip) return { ...skip, relaunched: count };
  if (held) return { step: 'held', held, relaunched: count };
  return { step: 'launch', fresh: again, relaunched: again && !limited ? count + 1 : count };
}
