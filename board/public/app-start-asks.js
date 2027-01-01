// [Only a cancel ends a task's Start](../../docs/adr/2026-12-31-2215-only-a-cancel-ends-a-tasks-start.md)
// The two confirms of a Start: one that would stop the agents on its task, and a request for an agent on a staged or ready
// task, which cancels its Start. The board refuses either tap not confirmed (start-asks.mjs). Needs app-core.js.
globalThis.BoardView.part((B) => {
  const { esc, lasted, requestBy } = globalThis.BoardUI;
  // One working for less than a minute reads 1m.
  const STATES = { working: (a) => `working ${lasted(Math.min(Date.parse(a.since), Date.now() - 60_000))}`, waiting: () => 'waiting to start', briefing: () => 'being briefed' };
  // What a Start on it asks, by the agents on it now.
  const startWords = ({ ref, planners }) => {
    const wrote = planners.some((a) => a.state === 'working') ? ' What they wrote so far stays in the notes.' : '';
    return {
      title: `Start ${ref}?`,
      ...(planners.length ? {
        message: `No agent runs on a started task.${wrote}`,
        after: `<p class="confirm-list-head" id="confirmListHead">This will stop:</p><ul class="confirm-list" aria-labelledby="confirmListHead">${planners.map((a) => `<li>${esc(a.name)} · ${STATES[a.state](a)}</li>`).join('')}</ul>`,
        ok: `Stop ${planners.length === 1 ? 'agent' : 'agents'} and start`, danger: true,
      } : { message: 'Its agents have finished, so nothing stops.', after: '', ok: 'Start', danger: false }),
    };
  };
  const ASKED = {
    grill: { title: (ref) => `Grill ${ref}?`, does: 'grill' },
    prototype: { title: (ref) => `Prototype ${ref}?`, does: 'prototype' },
    visual: { title: (ref) => `Ask for a visual on ${ref}?`, does: 'draw visual' },
  };
  const STARTED = { staging: 'staged', ready: 'ready to build' };
  const cancelWords = ({ ref, storedPhase }, { flag, skill }) => {
    const { title, does } = skill ? { title: () => `Run /${skill} on ${ref}?`, does: `run /${skill}` } : ASKED[requestBy('flag', flag).brief];
    return { title: title(ref), message: `${ref} is ${STARTED[storedPhase]}. This cancels its Start and takes it back to discussing.`, ok: `Cancel Start and ${does}`, cancel: 'Keep Start' };
  };

  // The Start confirm that is open: its task's key and what draws its words again.
  let open = null;
  const confirmed = async ({ message, ...opts }) => (await B.confirm(message, opts) ? { confirmed: true } : null);
  // Confirms a tap on it, the built card, when it is one of the two: {start} for a Start, {flag} for a request or {skill}
  // for a skill's run. → the fields its tap carries, none for one that asks nothing, or null once the owner backs out
  async function askFirst(it, { start = false, flag, skill }) {
    if (start && it?.planners?.length) {
      try { return await confirmed({ ...startWords(it), live: (draw) => { open = { key: it.key, draw }; } }); } finally { open = null; }
    }
    return (flag || skill) && it?.lane === 'todo' && STARTED[it.storedPhase] ? confirmed(cancelWords(it, { flag, skill })) : {};
  }
  // The open Start confirm follows its task's agents: one that ended leaves the list, and with none left it only starts.
  function refreshStartAsk() {
    const it = open && B.state.board.items.find((i) => i.key === open.key);
    if (it) open.draw(startWords({ planners: [], ...it }));
  }
  Object.assign(B, { askFirst, refreshStartAsk });
});
