// The board's order of its items, each lane together, which board/domain.mjs sorts the board by and the page sorts a
// tap it draws at once by, so the card lands where the server will put it
// (docs/adr/2026-11-03-0223-each-lane-has-one-fixed-order.md). Each item carries its lane, isNew, forcedAt, bumpedAt, sortAt, order and key.
// Needs nothing else: board/page-enums.mjs runs this file in a vm context.
(function () {
  // [Force run is a group of its own, one step above a bump](../../docs/adr/2026-12-30-2110-force-run-is-a-group-of-its-own-one-step-above-a-bump.md)
  // A task's rank in every queue, the higher first: on Force run, bumped, or 0 for neither.
  const RANK = { forced: 2, bumped: 1 };
  const rankOf = ({ forcedAt, bumpedAt }) => (forcedAt ? RANK.forced : bumpedAt ? RANK.bumped : 0);

  const LANE_ORDER = { review: 0, progress: 1, todo: 2, done: 3 };
  // Every lane but Done lists the cards on Force run first, then the bumped ones, each in the lane's own order among
  // themselves, a bumped New ask included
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
  Object.assign(globalThis.BoardUI ||= {}, { RANK, rankOf, laneOrder });
})();
