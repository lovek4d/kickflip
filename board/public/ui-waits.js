// What waits on the orchestrator, as its sheet lists it and the board menu's Orchestrator row counts it
// ([The orchestrator's waits are in its one sheet](../../docs/adr/2027-01-01-1730-the-orchestrators-waits-are-in-its-one-sheet.md)):
// the rows from /api/board's orchestratorWaits (waitsRows), the task it is on now apart from what still waits
// (waitsSplit), and the sheet's list of both (waitsBody), which app-header.js draws.
// Each row takes its colour from the tone the server sends on its wait (domain.mjs waitTone; AGENTS.md's
// colour priority). Needs ui.js, ui-progress-bar.js and ui-icon-text.js.
(function () {
  // docs/adr/2026-11-16-0856-the-waits-sheet-lists-one-row-per-card-for-what-the-orchestrator-owes-now.md
  // The sheet's rows from orchestratorWaits, in its order: one per card, for the card's oldest wait the orchestrator owes
  // now, with others, the rest it owes. A wait in another's hands (owed null), such as a checked build's while its lander
  // lands it, is no row; an investigate is
  // the backlog, so it is the card's row only while nothing else waits on it. A wait with no card is keyed by its event,
  // so each is its own row, and so is each PR comment waiting for a reply
  // (docs/adr/2026-11-28-2157-each-pr-comment-waits-until-answered-or-skipped.md). → [{...wait, others}]
  function waitsRows(waits) {
    const byCard = new Map();
    const rowOf = (w) => (w.kind === 'pr-comment' ? `${w.key} pr-comment ${w.id}` : w.key);
    for (const w of waits) if (w.owed !== null) byCard.set(rowOf(w), [...(byCard.get(rowOf(w)) || []), w]);
    return [...byCard.values()].map((own) => {
      const owed = own.length > 1 ? own.filter((w) => w.kind !== 'investigate') : own;
      const oldest = owed.reduce((a, b) => (b.since < a.since ? b : a));
      return { ...oldest, others: owed.filter((w) => w !== oldest) };
    });
  }
  // The board is /api/board's answer and state the orchestrator's (ui-enums.js JOIN_STATES). → {now, waiting}: now is the
  // card it is thinking about, {it, steps}, its steps the waits of its own row, or null in any state but working; waiting
  // is every other row, which is what the menu counts. A PR comment on that card is a wait of its own, so it stays in
  // waiting.
  function waitsSplit({ items, orchestratorWaits = [] }, state) {
    const it = state === 'working' && items.find((i) => i.working);
    const rows = waitsRows(orchestratorWaits);
    const own = it && rows.find((w) => w.key === it.key && w.kind !== 'pr-comment');
    return { now: it ? { it, steps: own ? [own, ...own.others] : [] } : null, waiting: rows.filter((w) => w !== own) };
  }
  // One row: its ref, its title and its steps, each HTML. opens: the card it opens, null for one that opens nothing.
  const rowHtml = ({ ref, title, steps, opens }) => {
    const { esc } = globalThis.BoardUI;
    const inner = `<span class="waits-ref">${esc(ref)}</span><span class="waits-main"><span class="waits-title">${title}</span><span class="waits-sub">${steps}</span></span>`;
    return `<li class="waits-row">${opens ? `<button type="button" class="waits-open" data-wait-open="${esc(opens)}">${inner}</button>` : `<div class="waits-open">${inner}</div>`}</li>`;
  };
  // rows from waitsRows; items is the board's cards: a row on one of them opens it; a row with no card (an overnight
  // triage, another board's question) names its event and opens nothing. Each step the row owes, the oldest first, reads
  // in the words its wait carries (board/wait-kinds.mjs step), with its duration in its own tone.
  // A PR comment's row names who wrote it and its first words, with a link to it, so it opens nothing itself.
  // links: a card's key => its ui-links.js linkContext.
  /**
   * @param {any[]} rows
   * @param {any[]} items
   * @param {{links?: (key: string) => any, now?: number}} [options]
   */
  function waitsList(rows, items, { links = () => ({}), now = Date.now() } = {}) {
    const { esc, counted, linkText, refText } = globalThis.BoardUI;
    const cards = new Set(items.map((i) => i.key));
    const stepOf = (w) => counted(`waits-step it-${w.tone}`, w.step, w.since, '', now);
    return `<ul class="waits-list">${rows.map((w) => {
      const comment = w.kind === 'pr-comment';
      const button = cards.has(w.key) && !comment;
      const title = comment ? `<strong>${esc(w.who)}</strong>: “${linkText(w.words, links(w.key))}” <a href="${esc(w.url)}" target="_blank" rel="noopener">Open comment ↗</a>` : (button ? refText : linkText)(w.title, links(w.key));
      return rowHtml({ ref: w.ref, title, steps: [w, ...(w.others || [])].map(stepOf).join(''), opens: button ? w.key : null });
    }).join('')}</ul>`;
  }
  // The states in which it takes the next one by itself, so the list's order is the order it goes in.
  const TAKES = ['working', 'awake', 'asleep'];
  const EMPTY = { asleep: 'The hub starts it when something does.', awake: 'New messages, taps and finished builds show up here.' };
  const CHECK = '<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m8 12.5 2.8 2.8L16 9.5"/></svg>';
  // The sheet's list: the card it is on under Now, with how long it has thought about it and the steps it is thinking
  // through, then every other row under Waiting and their number, or that nothing waits. state is its state (ui-enums.js
  // JOIN_STATES): a fault leaves out the tick.
  /**
   * @param {{now: any, waiting: any[]}} split
   * @param {any[]} items
   * @param {{state: string, links?: (key: string) => any}} options
   */
  function waitsBody({ now, waiting }, items, { state, links = () => ({}) }) {
    const { counted, refText, JOIN_STATES } = globalThis.BoardUI;
    const on = now ? `<h3 class="waits-head">Now</h3><div class="waits-now"><ul class="waits-list">${rowHtml({ ref: now.it.ref || '', title: refText(now.it.title, links(now.it.key)), opens: now.it.key,
      steps: counted('waits-step it-blue', 'thinking', now.it.workingSince, '') + now.steps.map((w) => `<span class="waits-step was">${refText(w.step, links(w.key))}</span>`).join('') })}</ul></div>` : '';
    if (waiting.length) return `${on}<h3 class="waits-head">Waiting · ${waiting.length}${TAKES.includes(state) ? '<span>in the order it takes them</span>' : ''}</h3>${waitsList(waiting, items, { links })}`;
    const more = now ? '' : EMPTY[state];
    return `${on}<div class="waits-none">${now || JOIN_STATES[state].colour === 'red' ? '' : CHECK}<p><strong>${now ? 'Nothing else is waiting.' : 'Nothing is waiting.'}</strong></p>${more ? `<p class="small muted">${more}</p>` : ''}</div>`;
  }
  Object.assign(globalThis.BoardUI ||= {}, { waitsRows, waitsSplit, waitsList, waitsBody });
})();
