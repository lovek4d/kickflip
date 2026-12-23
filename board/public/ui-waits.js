// What waits on the orchestrator, as the board menu's Active waits row counts it and its sheet lists it
// (docs/adr/2026-11-15-0930-the-board-header-counts-what-waits-on-the-orchestrator.md): the sheet's rows from
// /api/board's orchestratorWaits (waitsRows), the tone their count takes in the row (ui-header.js boardMenu; docs/adr/2026-12-02-0616-active-waits-is-the-board-menus-first-row.md), and the sheet's list of them. The count
// and each row take their colour from the tone the server sends on each wait (domain.mjs waitTone; AGENTS.md's colour
// priority). Needs ui.js, ui-progress-bar.js and ui-icon-text.js.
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
  const TONES = ['red', 'orange', 'grey'];
  const waitsTone = (rows) => TONES.find((t) => rows.some((w) => w.tone === t)) || 'grey';
  const waitsTitle = (count) => `Waiting on the orchestrator · ${count}`;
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
    const { esc, counted, linkText, refText } = BoardUI;
    const cards = new Set(items.map((i) => i.key));
    const stepOf = (w) => counted(`waits-step it-${w.tone}`, w.step, w.since, '', now);
    return `<ul class="waits-list">${rows.map((w) => {
      const comment = w.kind === 'pr-comment';
      const title = comment ? `<strong>${esc(w.who)}</strong>: “${linkText(w.words, links(w.key))}” <a href="${esc(w.url)}" target="_blank" rel="noopener">Open comment ↗</a>` : refText(w.title, links(w.key));
      const inner = `<span class="waits-ref">${esc(w.ref)}</span><span class="waits-main"><span class="waits-title">${title}</span>`
        + `<span class="waits-sub">${[w, ...(w.others || [])].map(stepOf).join('')}</span></span>`;
      return `<li class="waits-row">${cards.has(w.key) && !comment ? `<button type="button" class="waits-open" data-wait-open="${esc(w.key)}">${inner}</button>` : `<div class="waits-open">${inner}</div>`}</li>`;
    }).join('')}</ul>`;
  }
  Object.assign(globalThis.BoardUI ||= {}, { waitsRows, waitsTone, waitsList, waitsTitle });
})();
