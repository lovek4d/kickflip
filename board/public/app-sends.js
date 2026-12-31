// [A failed send retries by itself, and an X takes it back](../../docs/adr/2026-12-26-1045-a-failed-send-retries-by-itself-and-an-x-takes-it-back.md)
// What becomes of an outbox's sends: each is tried at once, then again by itself until the board has it or refuses it,
// and its X takes it back. Needs ui.js, whose retryGap and refusedWhy say when the next try goes and what a refusal is.
// An entry is {sendId, key?, ts, …the send's own}, and also tries and retryAt (how many failed, and when the next one
// starts, in ms) once a try failed, behind, the sendId of the failed one it waits for (app-outbox.js), back and backAt
// once its X was tapped, and refused, why the board won't take it.
(function () {
  const { sendWithin, heldAt, retryGap, refusedWhy } = globalThis.BoardUI;
  const LOOK_MS = 250;

  // [An old tap on a task never undoes a newer one](../../docs/adr/2026-12-31-1240-an-old-tap-on-a-task-never-undoes-a-newer-one.md)
  // When the owner made a change or a send, an ISO time: past every other this page made and the latest a server has told
  // it of (page-changes.mjs x-kickflip-changed), so a change made on a device whose clock is behind still counts as newer
  // than what the page showed. heardOf takes that time off r, an answer from a hub or a board.
  let heard = 0, last = 0;
  function madeNow() {
    last = Math.max(Date.now(), heard + 1, last + 1);
    return new Date(last).toISOString();
  }
  function heardOf(r) {
    const at = Date.parse(r?.headers?.get?.('x-kickflip-changed') ?? '');
    if (at > heard) heard = at;
  }

  // The one clock of a view's retries, whichever outbox they are in. A retry goes at its time, or as soon as its line
  // comes on screen. While the board is out of reach one of them goes at a time, the oldest or one that just came on
  // screen, on a time all of them share. It looks only while something retries.
  // later(ms, fn): the view's timer; online(): whether the board is in reach; shown(m): whether m's line is on screen.
  // A source is {retrying(), its entries waiting for a next try, go(m), which starts it → a promise, quiet?}. A quiet
  // one's go by their own times whatever the link, and never take the one try of a board out of reach.
  function retryClock({ later, online, shown }) {
    const sources = [];
    // By sendId, whether a retry's line was on screen at the last look.
    const seen = new Map();
    let winding = null;
    /** @type {{tries: number, at: number, out: boolean} | null} */
    let shared = null;
    const waiting = () => sources.flatMap((s) => s.retrying().map((m) => ({ m, quiet: Boolean(s.quiet), go: () => s.go(m) }))).sort((a, b) => a.m.ts.localeCompare(b.m.ts));
    const wind = () => { winding ??= later(LOOK_MS, () => { winding = null; look(); }); };
    // Notes whether m's line is on screen now. → whether it came on since the last look
    function cameOn(m) {
      const was = seen.get(m.sendId);
      seen.set(m.sendId, shown(m));
      return was === false && seen.get(m.sendId);
    }
    async function probe(retry, now) {
      shared.out = true;
      await retry.go();
      if (!shared) return;
      const tries = shared.tries + 1;
      shared = { tries, at: now + retryGap(tries, waiting().some(({ m }) => seen.get(m.sendId))), out: false };
    }
    function look() {
      const now = Date.now();
      const retries = waiting().map((r) => ({ ...r, came: cameOn(r.m) }));
      const up = online();
      for (const r of retries) if ((up || r.quiet) && (r.came || r.m.retryAt <= now)) r.go();
      const held = retries.filter((r) => !r.quiet);
      if (up) shared = null;
      else if (held.length) {
        shared ??= { tries: 1, at: now + retryGap(1, true), out: false };
        const next = held.find((r) => r.came) ?? (shared.at <= now ? held[0] : null);
        if (next && !shared.out) probe(next, now);
      }
      if (retries.length) wind();
    }
    return {
      add: (source) => { sources.push(source); },
      // A send left an outbox, so one that waited for it may be free to try again.
      wake: () => { if (waiting().length) wind(); },
      // How long after its start m's tries-th failed try is followed by the next, which the clock then watches for.
      // The first look at m is the next one, since a line can draw what shows it is on screen only once its try failed.
      gap(m, tries) { if (seen.has(m.sendId)) cameOn(m); wind(); return retryGap(tries, shown(m)); },
      look,
      // Every retry goes now, as the board is back in reach.
      all() { shared = null; for (const r of waiting()) r.go(); },
      // The page is hidden, so no line is on screen until it shows again.
      hide: () => { for (const id of seen.keys()) seen.set(id, false); },
    };
  }

  // The sends of one outbox.
  //   entries(), save(list)       the outbox, in send order
  //   next(lane, fresh)           the entries of lane that go next, side by side, among those fresh(m) says are untried
  //   laneOf(m)                   the lane an entry's first try waits its turn in
  //   waits(m)                    whether m goes only after an entry before it
  //   ready(m)                    → a promise of m with its files up, or null for one with none to wait for, whose try
  //                               starts at once
  //   post(m, signal)             one try; heldUrl(m), the board's check of whether it holds m, for sends with one
  //   takeBack(m, signal)         one try at taking m back → the board's {taken, why?}
  //   sent(m)                     the board has m, which left the outbox
  //   gone(m, why)                m left the outbox by its X; why, what already happened to one that stays, or null
  //   refused(m, why), changed(m), alive(), unreachable()
  //   quiet                       the clock's (retryClock)
  function outboxSends({ clock, entries, save, next, laneOf, waits = (_m) => false, ready = (_m) => null, post, heldUrl = null, takeBack, sent, gone, refused, changed, alive, unreachable, quiet = false }) {
    // The entries with a try out, and those with a take-back out.
    const trying = new Set();
    const leaving = new Set();
    const lanes = new Set();
    const find = (sendId) => entries().find((m) => m.sendId === sendId);
    const edit = (sendId, fields) => save(entries().map((m) => (m.sendId === sendId ? { ...m, ...fields } : m)));
    const drop = (sendId) => { save(entries().filter((m) => m.sendId !== sendId)); clock.wake(); };
    const fresh = (m) => !m.tries && !m.back && !m.refused && !trying.has(m.sendId) && !waits(m);
    const idle = (m) => (m.back ? !leaving.has(m.sendId) : !trying.has(m.sendId) && !waits(m));
    const go = (m) => (m.back ? leave(m.sendId) : attempt(m.sendId));
    clock.add({ retrying: () => entries().filter((m) => m.tries && idle(m)), go, quiet });

    function again(m, began) {
      const tries = (m.tries || 0) + 1;
      edit(m.sendId, { tries, retryAt: Math.max(Date.now(), began + clock.gap(m, tries)) });
    }
    // One try of a send.
    async function attempt(sendId) {
      let began = Date.now();
      let failure = null;
      trying.add(sendId);
      try {
        let up = find(sendId);
        const files = ready(up);
        if (files) up = await files;
        began = Date.now();
        // Its X may have been tapped while its files went up.
        const now = alive() && find(sendId);
        if (now && !now.back) await sendWithin((signal) => post(up, signal), heldUrl && heldAt(heldUrl(up)));
      } catch (e) { failure = e; } finally { trying.delete(sendId); }
      if (!alive()) return;
      if (failure?.unreachable) unreachable();
      const m = find(sendId);
      if (!m || m.back) return;
      const why = refusedWhy(failure);
      if (!failure) {
        drop(sendId);
        sent(m);
      } else if (why) {
        edit(sendId, { refused: why, tries: undefined, retryAt: undefined });
        refused(m, why);
      } else again(m, began);
      changed(m);
      flush(laneOf(m));
    }
    // One try at taking a send back.
    async function leave(sendId) {
      const began = Date.now();
      let answer = null;
      let failure = null;
      leaving.add(sendId);
      try { answer = await sendWithin((signal) => takeBack(find(sendId), signal)); } catch (e) { failure = e; } finally { leaving.delete(sendId); }
      if (!alive()) return;
      if (failure?.unreachable) unreachable();
      const m = find(sendId);
      if (!m) return;
      const why = refusedWhy(failure);
      if (failure && !why) again(m, began);
      else {
        drop(sendId);
        gone(m, why ?? answer?.why ?? null);
      }
      changed(m);
      flush(laneOf(m));
    }
    // The first tries of lane's entries, in order.
    async function flush(lane) {
      if (lanes.has(lane)) return;
      lanes.add(lane);
      try {
        for (let list = next(lane, fresh); list.length && alive(); list = next(lane, fresh)) await Promise.all(list.map((m) => attempt(m.sendId)));
      } finally { lanes.delete(lane); }
    }
    return {
      flush,
      // What an earlier page left of its tries goes out again at once.
      resume() {
        for (const m of entries()) if ((m.tries || m.back) && idle(m)) go(m);
        for (const lane of new Set(entries().map(laneOf))) flush(lane);
      },
      tryNow(sendId) {
        const m = find(sendId);
        if (m?.tries && idle(m)) go(m);
      },
      // The X on m's line. One the board refused is nowhere but here.
      dismiss(sendId) {
        const m = find(sendId);
        if (!m || m.back) return;
        if (m.refused) {
          drop(sendId);
          gone(m, null);
        } else {
          edit(sendId, { back: true, backAt: madeNow(), tries: undefined, retryAt: undefined });
          leave(sendId);
        }
        changed(m);
        // What waited for it goes.
        flush(laneOf(m));
      },
      // docs/adr/2026-11-30-2305-a-send-is-not-sent-only-once-the-board-holds-nothing-under-its-send-id.md: a retrying send
      // whose sendId the board turns out to hold (have) reached it after all, its answer lost.
      held(have) {
        for (const m of entries().filter((o) => o.tries && !o.back && have.has(o.sendId))) {
          drop(m.sendId);
          sent(m);
          changed(m);
          flush(laneOf(m));
        }
      },
      // A send the board refused goes again, as what was wrong with it is gone.
      mend(sendId) {
        edit(sendId, { refused: undefined });
        flush(laneOf(find(sendId)));
      },
    };
  }
  // Settles once every file of a send's boxes is up. again: on a later try, those that failed upload again. A file that
  // can never go up, as one over the size limit or lost in a reload, refuses the send, naming it.
  async function filesUp(boxes, site, again) {
    const { BoardAttach } = /** @type {any} */ (globalThis);
    if (again) for (const box of boxes) BoardAttach.retryFailed(box, site);
    if ((await Promise.all(boxes.map((box) => BoardAttach.settled(box, site)))).every(Boolean)) return;
    const never = boxes.flatMap((box) => BoardAttach.list(box, site)).find((f) => f.final);
    throw never ? Object.assign(new Error(never.error), { status: 400, reason: `${never.name}: ${never.error}` }) : new Error('Upload failed');
  }
  // Where an entry's send is, as its line draws it (ui-progress-bar.js sendState).
  const stateOf = (m) => ({ sendId: m.sendId, state: m.refused ? 'refused' : m.tries || m.behind ? 'retrying' : 'sending', ...(m.back ? { back: true } : {}), ...(m.refused ? { why: m.refused } : {}) });
  Object.assign(globalThis.BoardUI, { retryClock, outboxSends, filesUp, stateOf, madeNow, heardOf });
})();
