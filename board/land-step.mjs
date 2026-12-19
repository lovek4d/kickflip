// docs/adr/2026-11-14-0725-one-land-step-decides-a-verified-cards-land.md
// docs/adr/2026-11-14-0031-a-land-step-reads-landables-skips.md
// The one next step of a verified card's land: runs.mjs launchLanders acts on it, and the card's status line
// and the orchestrator's waits line print it (domain.mjs landOf), so no line promises a launch the server won't make. verified is the
// verification the card waits to land, entry its data/landers.json entry {verified, pid, log, relaunched, handedBack}
// (relaunched counts the launches after the first for that verification), alive whether the entry's process lives,
// held the words for what holds the server's launches of its kind now (shared/usage-gate.mjs launchHeldWords) or null,
// and limited whether the entry's run ended on the usage limit, which spends no relaunch. skip is what
// landable.mjs skips the card for, as domain.mjs landSkipOf gives it with what blocks the card, or null: {step: 'worktree-gone'},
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

// What each land step says: on the card's status line (card), and as the Next of the orchestrator's wait on it (next),
// stall the words of the orchestrator's stall, the step's way out when no fix comes.
export const LAND_WORDS = {
  running: { card: () => 'Lander running', next: () => 'A lander is landing the verified build' },
  launch: { card: () => 'Lander starting', next: () => 'The board launches a lander within a minute to land the verified build' },
  held: { card: ({ held }) => `Landing held: ${held}`, next: ({ held }) => `Landing held: ${held}; the board launches a lander once that clears` },
  blocked: { card: ({ blocked }) => `Landing blocked ${blocked}`, next: ({ blocked }) => `Landing blocked ${blocked}; the board launches a lander once nothing blocks it` },
  resuming: { card: () => 'Builder resuming to fix its land', next: () => 'The board resumes its builder with what its land hit, or with your builder resume; its builder done lands it' },
  asking: { card: () => 'Landing waits on its open question', next: () => 'Landing waits on its open question; the board launches a lander once it is answered' },
  'worktree-gone': { card: () => "Lander can't start: its worktree is gone", next: ({ key, stall }) => `Its worktree is gone, so no lander can start: restore ${key}'s worktree from its branch, or ${stall}` },
  fault: { card: () => 'Lander exited twice without landing', next: ({ key, stall }) => `Its lander exited twice without landing: read its log, then file the fix with item add ${key.split('/')[0]} --title "<the fix>" --notes "<what its log says>" --parent ${key} --blocks ${key} --phase discussing --text "<first message>" (it blocks this task until the fix lands), board.mjs lander ${key} to try once more, or ${stall}` },
  // docs/adr/2026-12-02-1100-a-land-pushes-before-it-cleans-up.md: a fault whose commit is on base and not on origin
  // (domain.mjs landOf). then is the land step it waits on.
  unpushed: {
    card: ({ unpushed }) => unpushedWhy(unpushed),
    next: ({ unpushed, key, stall }) => {
      const { then } = unpushed;
      const how = then.step === 'fault' ? `Its lander exited twice: clear what stops the push, then board.mjs lander ${key} pushes and finishes it without testing again`
        : `Its next lander pushes and finishes it without testing again. ${LAND_WORDS[then.step].next({ ...then, key, stall })}`;
      return `${unpushedWhy(unpushed)}. ${how}`;
    },
  },
};
const unpushedWhy = ({ base, error }) => `${base} didn't reach origin: ${error ?? 'its land stopped before the push'}`;
