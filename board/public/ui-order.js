// The board's order of its items, each lane together, which board/domain.mjs sorts the board by and the page sorts a
// tap it draws at once by, so the card lands where the server will put it
// (docs/adr/2026-11-03-0223-each-lane-has-one-fixed-order.md). Each item carries its lane, isNew, forcedAt, bumpedAt, softBumps, sortAt, order and key.
// Needs nothing else: board/page-enums.mjs runs this file in a vm context.
(function () {
  // [Force run is a group of its own, one step above a bump](../../docs/adr/2026-12-30-2110-force-run-is-a-group-of-its-own-one-step-above-a-bump.md)
  // [What blocks a bumped task gets a soft bump](../../docs/adr/2026-12-30-2234-what-blocks-a-bumped-task-gets-a-soft-bump.md)
  // A task's rank in every queue, the higher first: on Force run, bumped, soft-bumped, or 0 for none. The host's line
  // keeps these numbers on disk, where 1 already means bumped, so a soft bump's falls between.
  const RANK = { forced: 2, bumped: 1, soft: 0.5 };
  const rankOf = ({ forcedAt, bumpedAt, softBumps }) => (forcedAt ? RANK.forced : bumpedAt ? RANK.bumped : softBumps ? RANK.soft : 0);
  // The soft bumps among items: every open task that blocks an open bumped one, through any number of tasks, and has no
  // bump of its own. A task that can't be bumped has none, but what blocks it still does.
  // → Map key → [{key, ref}], the bumped tasks it blocks, which the task carries as softBumps
  function softBumpsOf(items) {
    const open = new Map(items.filter((i) => i.lane !== 'done').map((i) => [i.key, i]));
    const soft = new Map();
    for (const bumped of open.values()) {
      if (!bumped.bumpedAt) continue;
      // A Set walks what is added to it on the way, each task once, so a loop of blocks ends.
      const chain = new Set([bumped]);
      for (const it of chain) {
        for (const blocker of (it.blockers || []).map((b) => open.get(b.key))) if (blocker && !blocker.finished) chain.add(blocker);
      }
      chain.delete(bumped);
      for (const it of chain) if (it.bumpable && !it.bumpedAt) soft.set(it.key, [...(soft.get(it.key) || []), { key: bumped.key, ref: bumped.ref }]);
    }
    return soft;
  }

  const LANE_ORDER = { review: 0, progress: 1, todo: 2, done: 3 };
  // Every lane but Done lists the cards on Force run first, then the bumped ones, then the soft-bumped, each in the
  // lane's own order among themselves, a bumped New ask included
  // (docs/adr/2026-10-29-1639-a-card-that-hasnt-started-can-be-bumped.md,
  // docs/adr/2026-11-06-1700-a-bump-marks-the-priority-through-every-lane.md). Todo, In Progress and In Review list the rest oldest first by sortAt (when the card was made), a card with no
  // time last, the first added to its item file on top, so a New ask joins the bottom, a card keeps its place among the
  // others as it moves between lanes; the pull has its own order (board/pull-queue.mjs)
  // (docs/adr/2026-12-03-2348-open-lanes-list-oldest-made-first.md,
  // docs/adr/2026-11-06-0300-a-new-task-lands-at-the-bottom-of-todo-and-flashes-blue.md). Done lists its
  // cards newest first by sortAt, a card with no time last, the last added to its item file on top.
  function laneOrder(a, b) {
    const at = (i) => String(i.sortAt || '');
    const oldestFirst = a.lane !== 'done';
    const timeless = (i) => (at(i) ? 0 : 1);
    const age = oldestFirst ? timeless(a) - timeless(b) || at(a).localeCompare(at(b)) : at(b).localeCompare(at(a));
    const added = oldestFirst ? a.order - b.order : b.order - a.order;
    return LANE_ORDER[a.lane] - LANE_ORDER[b.lane] || rankOf(b) - rankOf(a) || age || added || a.key.localeCompare(b.key);
  }
  Object.assign(globalThis.BoardUI ||= {}, { RANK, rankOf, softBumpsOf, laneOrder });
})();
