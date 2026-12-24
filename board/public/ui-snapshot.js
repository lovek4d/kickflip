// The board this device last held, saved in IndexedDB with its change number and every card's thread and notes, which
// the board page paints live on open and catches up from (docs/adr/2026-11-05-1819-the-board-syncs-by-change-number.md,
// docs/adr/2026-11-14-1340-threads-ride-the-boards-sync.md, docs/adr/2026-11-15-1200-notes-ride-the-boards-sync.md).
// Needs ui.js.
(function () {
  // docs/adr/2026-12-21-1500-the-board-draws-first-and-the-sync-fills-in-the-rest.md
  // The answers that bring what a whole board leaves out (board/sync.mjs syncAnswer), in the order the page asks for them.
  const SYNC_PARTS = ['open', 'done'];
  const syncUrl = (part) => `api/sync?cards=${part}`;
  // The parts a board still needs: those in owes, and any with a card whose thread threads lacks, since an answer brings
  // every card's of its part.
  const owedParts = (board, threads, owes) => SYNC_PARTS.filter((part) => owes.includes(part) || board.items.some((i) => (i.lane === 'done') === (part === 'done') && !threads.has(i.key)));
  // board with the context and options of its questions that lack them, from a sync answer's questions.
  const withQuestions = (board, questions) => ({ ...board, owner: board.owner.map((q) => (q.options ? q : { ...q, ...questions[q.id] })) });

  // threads maps item keys to thread messages (app.js state.threadCache) and notes to their markdown (state.notesCache),
  // which the board's sync keeps for every card on it. → {shape, savedAt, board, threads, notes, owes} with those of the
  // cards on the board, and owes the parts that hadn't come when it was saved; shape is the number of the saved data's
  // shape (app.html data-shape), which every copy a page saves carries ([A saved copy is keyed on its shape's number](../../docs/adr/2026-12-21-0856-a-saved-copy-is-keyed-on-its-shapes-number.md)).
  const copyOf = (board, threads, notes, { shape, savedAt, owes = [] }) => {
    const onBoard = new Set(board.items.map((i) => i.key));
    const kept = (map) => Object.fromEntries([...map].filter(([key]) => onBoard.has(key)));
    return { shape, savedAt, board, threads: kept(threads), notes: kept(notes), owes };
  };

  // → {shape, savedAt, board, threads, notes, owes}, or null for anything copyOf didn't write in this shape: the page may read
  // another shape wrong. A copy from before owes reads as owing nothing.
  function readCopy(s, shape) {
    if (!s || s.shape !== shape || !Array.isArray(s.board?.items) || !Number.isInteger(s.board.version) || typeof s.savedAt !== 'string' || !Number.isFinite(Date.parse(s.savedAt))) return null;
    const entries = (v, ok) => Object.fromEntries(Object.entries(v && typeof v === 'object' ? v : {}).filter(([, x]) => ok(x)));
    return { shape, savedAt: s.savedAt, board: s.board, threads: entries(s.threads, Array.isArray), notes: entries(s.notes, (x) => typeof x === 'string'), owes: s.owes || [] };
  }

  // One transaction on a store of the copies' database: 'boards', each board's copy, or 'pages', a side page's answers
  // (pageCopy). fn(store) → the request whose result it resolves with. Rejects where IndexedDB is missing or refuses.
  // A browser may answer an open with no event at all, so this may never settle and nothing drawn from the network waits
  // for it ([The board never waits for its saved copy](../../docs/adr/2026-12-22-0647-the-board-never-waits-for-its-saved-copy.md)).
  function copyStore(name, mode, fn) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open('kickflip-boards', 2);
      open.onupgradeneeded = () => { for (const s of ['boards', 'pages']) if (!open.result.objectStoreNames.contains(s)) open.result.createObjectStore(s); };
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction(name, mode);
        const req = fn(tx.objectStore(name));
        tx.oncomplete = () => { db.close(); resolve(req.result); };
        tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
      };
    });
  }

  // The last answer from each URL a task's notes (app-reader.js) and Settings read, for showing while the board can't be reached
  // (docs/adr/2026-11-06-0135-a-board-out-of-reach-keeps-its-copy-or-shows-a-landing.md). read(url) → {savedAt, body} or null.
  const pageCopy = {
    save: (url, body) => copyStore('pages', 'readwrite', (store) => store.put({ savedAt: new Date().toISOString(), body }, url)).catch(() => {}),
    read: (url) => copyStore('pages', 'readonly', (store) => store.get(url)).then((c) => (typeof c?.savedAt === 'string' ? c : null), () => null),
    // A copy of one answer, {shape, data}: what the hub page, its settings (HubKit.live) and Board settings
    // (settings-answers.js) read and save. An answer the hub stamped lower than the copy of this shape is older
    // (hub/views.mjs nextStamp) and leaves it; read and written in one transaction, so two saves can't cross.
    saveAnswer: (url, shape, data) => copyStore('pages', 'readwrite', (store) => {
      const was = store.get(url);
      was.onsuccess = () => {
        const copy = was.result?.body;
        if (copy?.shape === shape && data.stamp < copy.data?.stamp) return;
        store.put({ savedAt: new Date().toISOString(), body: { shape, data } }, url);
      };
      return was;
    }).catch(() => {}),
    // Saves each of urls' answer, from get(url) as syncCopy takes it, where the copy is missing or of another shape, so
    // the page opens drawn after an update that changes the shape (shell.js). A failed answer leaves its copy as it was.
    async refill(urls, shape, get) {
      for (const url of urls) {
        if ((await pageCopy.read(url))?.body?.shape === shape) continue;
        let data;
        try { data = await get(url); } catch { continue; }
        await pageCopy.saveAnswer(url, shape, data);
      }
    },
  };

  // The copy of the board at key, the board view's site URL, whatever its shape. → readCopy's answer
  const boardCopy = (key) => copyStore('boards', 'readonly', (store) => store.get(key)).then((s) => readCopy(s, s?.shape), () => null);

  // Catches the saved copy of the board at key up to the hub's board with no page on it (shell.js keepFresh;
  // docs/adr/2026-11-15-1800-the-shell-keeps-every-sidebar-boards-saved-copy-fresh.md): by the changes since the copy's
  // number when it was saved in shape, else whole, then the parts it owes. get(url) → the answer's JSON, rejecting on a
  // failed one. → the saved board's number, or null when the copy was replaced meanwhile, which the board's own page saved
  // and so is no older.
  async function syncCopy(key, shape, get) {
    const read = () => copyStore('boards', 'readonly', (store) => store.get(key));
    const was = await read();
    const copy = readCopy(was, shape);
    const answer = await get(`${key}api/board${copy ? `?since=${copy.board.version}` : ''}`);
    const patched = copy && answer.since !== undefined;
    const threads = new Map(patched ? Object.entries(copy.threads) : []);
    const notes = new Map(patched ? Object.entries(copy.notes) : []);
    let board = patched ? globalThis.BoardUI.applyPatch(copy.board, answer) : answer;
    if (patched) {
      const patch = globalThis.BoardUI.threadPatch(threads, answer.threads || {});
      for (const [k, msgs] of patch.set) threads.set(k, msgs);
      for (const k of patch.stale) threads.set(k, await get(`${key}api/thread?key=${encodeURIComponent(k)}`));
      for (const [k, md] of Object.entries(answer.notes || {})) if (md === null) notes.delete(k); else notes.set(k, md);
    }
    for (const part of patched ? owedParts(board, threads, copy.owes) : SYNC_PARTS) {
      const rest = await get(key + syncUrl(part));
      for (const [k, msgs] of Object.entries(rest.threads)) {
        threads.set(k, msgs);
        if (k in rest.notes) notes.set(k, rest.notes[k]); else notes.delete(k);
      }
      board = withQuestions(board, rest.questions);
    }
    const now = await read();
    if (now?.savedAt !== was?.savedAt || now?.shape !== was?.shape) return null;
    await copyStore('boards', 'readwrite', (store) => store.put(copyOf(board, threads, notes, { shape, savedAt: board.generatedAt }), key));
    return board.version;
  }

  // The board's items as this browser's outbox has them drawn
  // (docs/adr/2026-11-17-1335-a-sending-card-button-spins-and-the-lane-waits-for-the-board.md): a card with a tap in the
  // outbox, queued or in flight and not failed, carries its tapped buttons as sending, a list of acts ('finish', 'build',
  // 'merge', 'hold', 'resume', 'reopen', 'cancel', 'bump', and each request's flag from ui-requests.js REQUESTS),
  // which draws each of those buttons disabled (ui.js SENDING; its thread line carries the spinner,
  // docs/adr/2026-11-18-2100-a-card-tap-logs-a-sending-line-and-its-button-just-disables.md), and drops the Action needed a tapped button resolves,
  // keeping it as resolved for the card's top-right glyph, which stays drawn, disabled (ui-cards.js ownerNext). Its lane,
  // phase and order stay as the board has them until the board answers. A Merge also reads merging (ui-cards.js mergeButton).
  // A condition put on or cleared is Block's or Unblock's tap, from its Blocked by chip too; a blocker's is no button's.
  const TAP_ACTS = { 'card-done': () => 'finish', 'card-merge': () => 'merge', 'card-hold': (m) => (m.fields.hold ? 'hold' : 'resume'), 'card-reopen': () => 'reopen',
    'card-block': (m) => (m.fields.until === undefined ? null : m.fields.on ? 'hold' : 'resume'),
    'card-cancel': () => 'cancel', 'card-bump': () => 'bump', 'card-unbump': () => 'bump',
    ...Object.fromEntries(globalThis.BoardUI.REQUESTS.map((r) => [r.event, () => r.flag])) };
  const tapAct = (m) => (m.intent === 'build' ? 'build' : TAP_ACTS[m.kind]?.(m));
  const tapped = (items, outbox) => {
    const sending = new Map();
    // docs/adr/2026-11-22-0200-a-card-carries-board-only-tags.md: a tag's pick or × (card-tag) disables nothing; its card
    // draws with the tag put on or taken off at once.
    const picks = new Map();
    // An extra reviewer's pick or × (card-reviewer) draws the same way.
    const reviewing = new Map();
    // docs/adr/2026-11-25-0405-the-owner-links-and-unlinks-a-cards-related-to-by-hand.md: a link's pick or × (card-relate)
    // disables nothing either; both cards draw with the link made or gone at once, as a link shows on both.
    const relinks = new Map();
    const relink = (key, other, on) => relinks.set(key, [...(relinks.get(key) || []), { other, on }]);
    // docs/adr/2026-12-04-2330-the-owner-adds-and-removes-blockers-by-hand.md: a blocker's pick or × (card-block)
    // disables nothing either, a condition's only Block or Unblock (TAP_ACTS); its card's Blocked by row and the blocker's Blocks row draw it put on or
    // taken off at once, and its footer as the board answers.
    const reblocks = new Map();
    const reblocking = new Map();
    // A bell (card-bell) disables nothing; its card draws with the bell lit, or it and any reminder gone, at once.
    const bells = new Map();
    // A card with a failed send in the outbox carries notSent, red on its card (ui-cards.js timeLine).
    const failed = new Set();
    for (const m of outbox) {
      const key = m.key ?? m.fields?.key;
      if (m.failed && key) failed.add(key);
      if (m.kind === 'card-tag' && !m.failed) picks.set(key, [...(picks.get(key) || []), m.fields]);
      if (m.kind === 'card-reviewer' && !m.failed) reviewing.set(key, [...(reviewing.get(key) || []), m.fields]);
      if (m.kind === 'card-bell' && !m.failed) bells.set(key, m.fields.on ? { bell: true } : { bell: false, remindWhen: null });
      if (m.kind === 'card-block' && !m.failed) {
        reblocks.set(key, [...(reblocks.get(key) || []), m.fields]);
        const { dep, on } = m.fields;
        if (dep) reblocking.set(dep, [...(reblocking.get(dep) || []), { other: key, on }]);
      }
      if (m.kind === 'card-relate' && !m.failed) {
        relink(key, m.fields.other, m.fields.on);
        relink(m.fields.other, key, m.fields.on);
      }
      const act = !m.failed && tapAct(m);
      if (!act) continue;
      sending.set(key, [...new Set([...(sending.get(key) || []), act])]);
    }
    if (!sending.size && !picks.size && !reviewing.size && !relinks.size && !reblocks.size && !bells.size && !failed.size) return items;
    const { BUTTON, resolvedByOf } = globalThis.BoardUI;
    const resolves = { finish: BUTTON.done, build: BUTTON.implement, merge: BUTTON.merge };
    const same = (a, b) => a.toLowerCase() === b.toLowerCase();
    const picked = (tags, { tag, on }) => (on ? (tags.some((t) => same(t, tag)) ? tags : [...tags, tag]) : tags.filter((t) => !same(t, tag)));
    const reviewed = (extras, { reviewer, name, on }) => [...extras.filter((r) => r.id !== reviewer), ...(on ? [{ id: reviewer, name }] : [])];
    const byKey = new Map(items.map((i) => [i.key, i]));
    const linked = (related, { other, on }) => {
      const kept = related.filter((l) => l.key !== other);
      const card = byKey.get(other);
      return on && card ? [...kept, { key: other, ref: card.ref, lane: card.lane }] : kept;
    };
    // A blocker as the Blocked by row draws it: a PR or another board's task linking where board/deps.mjs outsideLink
    // does, else a card, with its lane when it is among items.
    const blockerOf = (dep) => {
      const pr = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(dep);
      const task = /^([\w-]+):(.+)$/.exec(dep);
      if (pr) return { key: dep, ref: dep, url: `https://github.com/${pr[1]}/pull/${pr[2]}` };
      if (task) return { key: dep, ref: dep, url: `/${task[1]}/#selectedCard=${encodeURIComponent(task[2])}` };
      const card = byKey.get(dep);
      return card ? { key: dep, ref: card.ref, lane: card.lane } : { key: dep, ref: dep.slice(dep.indexOf('/') + 1) };
    };
    const reblocked = ({ blockers, condition }, { dep, until, on }) => (until !== undefined ? { blockers, condition: on ? until.trim() : null }
      : { blockers: [...blockers.filter((b) => b.key !== dep), ...(on ? [blockerOf(dep)] : [])], condition });
    return items.map((item) => {
      const it = failed.has(item.key) ? { ...item, notSent: true } : item;
      const acts = sending.get(it.key);
      const tags = picks.get(it.key)?.reduce(picked, it.tags || []);
      const related = relinks.get(it.key)?.reduce(linked, it.related || []);
      const blocked = reblocks.get(it.key)?.reduce(reblocked, { blockers: it.blockers || [], condition: it.condition ?? null });
      const blocks = reblocking.get(it.key)?.reduce(linked, it.blocks || []);
      const extraReviewers = reviewing.get(it.key)?.reduce(reviewed, it.extraReviewers);
      // An extra taken off leaves the card's reviewers too, as one put on has no PR face to draw until the board answers.
      const reviewers = extraReviewers && it.reviewers.filter((n) => !it.extraReviewers.some((r) => r.name === n) || extraReviewers.some((r) => r.name === n));
      const drawn = { ...(tags ? { tags } : {}), ...(extraReviewers ? { extraReviewers, reviewers } : {}), ...(related ? { related } : {}), ...blocked, ...(blocks ? { blocks } : {}),...bells.get(it.key) };
      if (!acts) return Object.keys(drawn).length ? { ...it, ...drawn } : it;
      const clears = acts.some((act) => resolves[act] === resolvedByOf(it.action));
      return { ...it, ...drawn, sending: acts, ...(acts.includes('merge') ? { merging: true } : {}), ...(clears ? { action: null, resolved: it.action } : {}) };
    });
  };

  // The board's items as the answer outbox has them drawn: a card whose open questions all have an answer set in it,
  // sending or sent and not failed, draws as answered, with no open items and its Questions button not orange, until the
  // board's snapshot shows them answered. A set that failed puts the card back as the board has it, and a card with a
  // question no set answers is untouched. owner: the board's questions; sets: the answer outbox (ui-questions.js ANSWER_OUTBOX).
  const answered = (items, sets, owner) => {
    const sent = new Set(sets.filter((m) => m.answers && !m.failed).flatMap((m) => m.answers.map((a) => a.id)));
    if (!sent.size) return items;
    const { ACTION_KIND } = globalThis.BoardUI;
    return items.map((it) => {
      if (!it.questions?.open) return it;
      const open = owner.filter((q) => q.topic === `item:${it.key}` && q.state === 'open');
      if (!open.length || !open.every((q) => sent.has(q.id))) return it;
      const asking = it.action?.kind === ACTION_KIND.questions || it.action?.kind === ACTION_KIND.pick;
      return { ...it, questions: { ...it.questions, open: 0, answered: it.questions.answered + it.questions.open }, action: asking ? null : it.action };
    });
  };

  // before and after map a line's id to its text; the ids of the lines that are new or read differently flash once.
  const changedLines = (before, after) => Object.keys(after).filter((id) => globalThis.BoardUI.record(before, id) !== after[id]);

  // What counts as a card's update: a new thread line, a lane, status or Next line change, or a PR or CI change
  // (docs/adr/2026-11-02-2354-an-updated-card-takes-a-brief-tint.md). Two board items read the same exactly when it is unchanged.
  const updateSign = (it) => JSON.stringify([it.threadCount ?? 0, it.lane ?? null, it.builder?.progress ?? null, it.working ?? null, it.keptAt ?? null, it.waitsOn ?? null,
    it.next ?? null, it.ownerNext ?? null, it.ask?.state ?? null, ...(it.prs || []).map((pr) => [pr.state, pr.isDraft, pr.reviewDecision, pr.checks?.state ?? null])]);

  Object.assign(globalThis.BoardUI, { copyOf, readCopy, copyStore, syncCopy, pageCopy, boardCopy, SYNC_PARTS, syncUrl, owedParts, withQuestions, tapped, answered, changedLines, updateSign });
})();
