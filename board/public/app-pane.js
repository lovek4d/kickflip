// The board view's pane: from 900px, beside the lanes, the surface the board's items open into (the reader, a card page, a
// card's questions; ui-sheet.js openSheet), each staying until closed; board settings is a centred modal over it. Under them, with none open, the landing: the board's
// name and chips counting what needs the owner, the questions and the ready cards, each setting the board
// filter to show only those (docs/adr/2026-11-17-2000-one-board-filter-replaces-waiting-on-you.md), then the board at a
// glance: its lanes, what's in progress and what's done today (glanceHtml). Below 900px there is
// no pane, and a sheet opens over the board; collapsed from its handle or the header's toggle (col-resize.js), as below 900px. A questions URL lands here at every width (shell.js go, focusQuestion).
// Needs app-core.js and app-lanes.js.
BoardView.part((B) => {
  const { $, state } = B;
  const { esc, refText, needsAction } = BoardUI;

  // The chips are the filter's boxes, in its order and with its names (ui-cards.js FILTER_BOXES), coloured by AGENTS.md's priority.
  // A chip glows in its tone while the board's filter shows only its box; a tap on it then clears the filter.
  // d: the board; items: its cards as the lanes draw them.
  function renderPane(d, items) {
    const cards = items.filter((it) => !it.isNew);
    const counts = BoardUI.filterCounts(d, cards);
    const chips = BoardUI.FILTER_BOXES.map(({ id, name, tone }) => `<button type="button" class="pane-chip ${tone}${B.showsOnly(id) ? ' on' : ''}" aria-pressed="${B.showsOnly(id)}" data-pane-show="${id}"><b>${counts[id]}</b> ${name}</button>`).join('');
    BoardUI.setHTML($('#boardPane'), `<div class="pane-landing"><h2>${esc(d.title || '')}</h2><div class="pane-chips">${chips}</div>${glanceHtml(d, cards)}</div>`);
  }

  // docs/adr/2026-11-17-1944-the-pane-landing-shows-the-board-at-a-glance.md
  // The glance under the chips, in three blocks. Lanes: a line per lane in board order, its count the lane header's
  // own (app-lanes.js laneCards), a short breakdown and a mark in the lane's colour (LANES tone), whatever its cards
  // are (docs/adr/2026-12-21-0522-one-action-needed-count-and-a-lanes-mark-is-its-lanes-colour.md); a tap opens the
  // lane and scrolls the board to it. In Progress: that lane's cards, red first, then orange, then grey, each colour
  // by when its build started, so a row holds its place while it builds; each reads its phase, its block or its fault.
  // Every one is listed, and the whole pane scrolls. Done: the last LANDED_SHOWN cards that reached Done today on this device's clock, newest first: merged, with or
  // without a PR (purple), or closed without merging (grey), a Show more row opening that many more in place and
  // Show less folding back once open (landedShown, kept until a reload), a Done card's sortAt being when it closed (domain.mjs
  // buildBoard) and its commit what it landed. An In Progress or done row selects its card. In Progress
  // and Done show the whole board, whatever the filter hides: they are its activity. Each block with nothing to
  // show keeps its heading and one grey line. Rows are keyed by card (ui.js setHTML), so one that stays is untouched;
  // one new since the last paint washes orange in In Progress and green in Done for WASH_MS.
  const LANDED_SHOWN = 5;
  let landedShown = B.place?.landedShown || LANDED_SHOWN;
  B.keep(() => ({ landedShown }));
  const WASH_MS = 1600;
  const RANK = ['danger', 'notice', 'info', 'success', 'merged', 'quiet'];
  const capital = (s) => `${s[0].toUpperCase()}${s.slice(1)}`;
  function faultOf(it) {
    if (it.stalled) return 'Stalled';
    if (it.rebaseFailed) return 'Rebase failed';
    if (it.landLine?.tone === 'danger') return it.land?.check ? 'Quick check failed' : 'Not merged';
    if (it.refusal) return 'Refused';
    if (it.builder?.loggedOut) return 'Logged out';
    return null;
  }
  // A blocked card's tone: blue, or orange while it also carries Action needed
  // ([blocked and staged read blue](docs/adr/2026-12-09-2135-blocked-and-staged-read-blue.md)).
  const blockedTone = (it) => (needsAction(it) ? 'notice' : 'info');
  // An In Progress card's state: kind, the part of the lane's tally it counts in, and its row's tone and word.
  function buildState(it) {
    const { builder } = it;
    const fault = faultOf(it);
    if (fault) return { kind: 'blocked', tone: 'danger', word: fault };
    if (it.blocked) return { kind: 'blocked', tone: blockedTone(it), word: it.blockedBy?.length ? `Blocked by ${it.blockedBy.map((b) => b.ref).join(', ')}` : 'Blocked' };
    if (builder?.pause?.paused) return { kind: 'paused', tone: 'quiet', word: 'Paused' };
    if (it.landLine?.tone === 'quiet') return { kind: 'paused', tone: 'quiet', word: 'Paused' };
    if (it.land?.state === 'fixing' && it.landLine) return { kind: 'working', tone: 'notice', word: 'Working' };
    if (it.waitsOn === 'checking') return { kind: 'verifying', tone: 'notice', word: 'Verifying' };
    if (!builder && globalThis.BoardUI.shownWait(it)) return { kind: 'working', tone: 'notice', word: it.working ? 'Thinking' : 'Waiting' };
    // A running land's word (domain.mjs builderOf landingOf): red once it failed.
    if (builder?.failed) return { kind: 'blocked', tone: 'danger', word: builder.word };
    if (builder?.word) return { kind: 'verifying', tone: 'notice', word: builder.word };
    if (builder) return { kind: builder.phase === 'verifying' ? 'verifying' : 'working', tone: 'notice', word: builder.phase ? capital(builder.phase) : 'Starting' };
    return { kind: 'paused', tone: 'quiet', word: 'Stopped' };
  }
  const today = (iso) => Boolean(iso) && new Date(iso).toDateString() === new Date().toDateString();
  const merged = (it) => it.phase === 'merged';
  const doneToday = (it) => it.lane === 'done' && today(it.sortAt);
  const landedToday = (it) => doneToday(it) && (Boolean(it.commit) || merged(it));
  const closedToday = (it) => doneToday(it) && !landedToday(it);
  const box = (id) => BoardUI.FILTER_BOXES.find((b) => b.id === id).matches;
  // The Todo tally's discussing count: not a filter box.
  const discussing = (it) => it.lane === 'todo' && ['new', 'discussing', 'grilling', 'prototyping', 'reading'].includes(it.phase);
  const tally = (pairs) => pairs.filter(([n]) => n).map(([n, words]) => `${n} ${words}`).join(' · ');
  function breakdown(laneId, cards) {
    const n = (match) => cards.filter(match).length;
    if (laneId === 'todo') return tally([[n(box('ready')), 'ready'], [n((it) => it.phase === 'staging' && !it.blocked), 'staged'], [n((it) => it.phase === 'triaging'), 'triaging'], [n((it) => it.phase === 'backlog'), 'backlog'], [n(discussing), 'discussing'], [n(box('blocked')), 'blocked']]);
    if (laneId === 'progress') {
      const kinds = cards.map((it) => buildState(it).kind);
      return tally(['working', 'verifying', 'blocked', 'paused'].map((kind) => [kinds.filter((k) => k === kind).length, kind]));
    }
    if (laneId === 'review') return tally([[cards.length, 'to review']]);
    const done = tally([[n(landedToday), 'merged'], [n(closedToday), 'closed']]);
    return done && `${done} today`;
  }

  // When each row (block and card key) was first drawn, null before the first paint: rows there then don't wash.
  // The paint a Show more tap causes counts as a first one: the rows it reveals appear at once.
  let firstDrawn = null;
  let showingMore = false;
  function washed(rowKeys) {
    const first = firstDrawn === null || showingMore;
    const now = Date.now();
    const next = new Map(rowKeys.map((k) => [k, firstDrawn?.get(k) ?? (first ? 0 : now)]));
    firstDrawn = next;
    return (k) => now - next.get(k) < WASH_MS;
  }

  const mark = (tone) => `<i class="glance-mark ${tone}"></i>`;
  function glanceHtml(d, items) {
    const lanes = B.LANES.map((lane) => {
      const all = items.filter((it) => it.lane === lane.id);
      const { count } = B.laneCards(d, lane.id, items);
      return `<button type="button" class="glance-row glance-lane" id="glance-lane-${lane.id}" data-glance-lane="${lane.id}">${mark(lane.tone)}<span class="glance-text"><span class="glance-name">${lane.name}</span><span class="glance-detail">${esc(breakdown(lane.id, all))}</span></span><span class="glance-end">${count}</span></button>`;
    }).join('');
    const started = (it) => String(it.builder?.at || it.laneSince || '');
    const building = items.filter((it) => it.lane === 'progress').map((it) => ({ it, state: buildState(it) }))
      .sort((a, b) => RANK.indexOf(a.state.tone) - RANK.indexOf(b.state.tone) || started(a.it).localeCompare(started(b.it)));
    const landedAll = items.filter(doneToday).sort((a, b) => String(b.sortAt).localeCompare(String(a.sortAt)));
    const landed = landedAll.slice(0, landedShown);
    const fresh = washed([...building.map(({ it }) => `b:${it.key}`), ...landed.map((it) => `l:${it.key}`)]);
    const row = (block, it, tone, word, cls = '', at = '') => `<button type="button" class="glance-row${cls}${fresh(`${block}:${it.key}`) ? ' fresh' : ''}" id="glance-${block}-${esc(it.key)}" data-glance-open="${esc(it.key)}">${mark(tone)}<span class="glance-text"><b>${esc(it.ref || '')}</b>${refText(it.title, B.links(it.key))}</span><span class="glance-end ${tone}">${esc(word)}${at ? ` <span data-ago="${esc(at)}">${esc(BoardUI.ago(at))}</span>` : ''}</span></button>`;
    const buildingRows = building.map(({ it, state: { tone, word } }) => row('b', it, tone, word)).join('');
    const moreRow = (id, words) => `<button type="button" class="glance-row glance-more" id="${id}" data-glance-landed="${id}"><span class="glance-text">${words}</span></button>`;
    const doneRows = landed.map((it) => {
      const [tone, word] = closedToday(it) ? ['quiet', 'closed'] : ['merged', 'merged'];
      return row('l', it, tone, word, ' landed', it.sortAt);
    }).join('')
      + (landedAll.length > landed.length ? moreRow('glance-show-more', `Show more (${landedAll.length - landed.length} more)`) : '')
      + (landedShown > LANDED_SHOWN && landedAll.length > LANDED_SHOWN ? moreRow('glance-show-less', 'Show less') : '');
    const none = (words) => `<div class="glance-none">${words}</div>`;
    return `<div class="glance"><h3>Lanes</h3><div class="glance-lanes">${lanes}</div>`
      + `<h3>In Progress</h3><div class="glance-building">${buildingRows || none('Nothing in progress')}</div>`
      + `<h3>Done today</h3><div class="glance-landed">${doneRows || none('Nothing done today')}</div></div>`;
  }

  // A Done row's time counts up on the page's tick with no repaint, as the hub page's status rows do (view-hub.js).
  B.tick(() => { for (const el of $('#boardPane')?.querySelectorAll('[data-ago]') || []) el.textContent = BoardUI.ago(el.dataset.ago); });

  B.on(B.root, 'click', (ev) => {
    const chip = ev.target.closest?.('[data-pane-show]');
    if (chip) { if (B.showsOnly(chip.dataset.paneShow)) B.clearFilter(); else B.showOnly([chip.dataset.paneShow]); return; }
    const landedMore = ev.target.closest?.('[data-glance-landed]');
    if (landedMore) { landedShown = landedMore.dataset.glanceLanded === 'glance-show-more' ? landedShown + LANDED_SHOWN : LANDED_SHOWN; showingMore = true; B.render(); showingMore = false; return; }
    const lane = ev.target.closest?.('[data-glance-lane]');
    if (lane) { B.openLane(lane.dataset.glanceLane); return; }
    const open = ev.target.closest?.('[data-glance-open]');
    if (open) B.focusCard(open.dataset.glanceOpen);
  });

  // The header's toggle, its right half filled while the pane is open (page.css).
  const toggle = $('#paneToggle');
  function labelToggle() {
    const open = !document.documentElement.classList.contains('pane-collapsed');
    toggle.setAttribute('aria-expanded', String(open));
    toggle.title = open ? 'Collapse the right pane' : 'Bring the right pane back';
  }
  labelToggle();
  B.on(document, 'pane-collapse', labelToggle);
  B.on(toggle, 'click', () => ColResize.togglePane());

  // The shell's one rule for a questions URL (shell.js go): it shows the board and asks here for the question or topic
  // id, or null for none → false while the board hasn't loaded, so the shell asks again. A card's question or topic
  // opens the card on the board under its questions sheet, which stacks over the open sheets (ui-sheet.js openSheet);
  // a card whose questions are all answered just opens. A topic of
  // no card opens its sheet over the board as it is. An id this copy of the board doesn't hold may be newer than it, as
  // a push's can be: the board reloads once, and the shell's retries wait up to WAIT_TRIES for a new copy. An id the new
  // copy doesn't hold either, or none, shows only the Questions filter's cards.
  const WAIT_TRIES = 20;
  let wait = null;
  function focusQuestion(id) {
    if (!state.board) return false;
    const card = BoardUI.cardOfQuestion(state.board, id);
    if (card) B.focusCard(card);
    if (id && B.openQuestionsSheet(id)) return true;
    if (card) return true;
    if (id) {
      if (wait?.id !== id) { wait = { id, board: state.board, tries: 0 }; B.reload(); }
      if (wait.board === state.board && wait.tries++ < WAIT_TRIES) return false;
    }
    B.showOnly(['questions']);
    return true;
  }

  Object.assign(B, { renderPane, focusQuestion });
});
