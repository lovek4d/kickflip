// A card's top right and its "…" menu: the owner's next glyph, the lit bell, a bumped card's up arrow, the "…", and the
// menu's items, with the links the menu's Linked narrows to. Needs ui.js, ui-links.js and ui-enums.js; load it before ui-cards.js.
(function () {
  const { esc, iconText, ACTION_KIND, SENDING } = globalThis.BoardUI;

  // A card's top right holds one bare orange glyph for the owner's next, before its "…", following the card's action (the
  // action flag): Start while the orchestrator's offer is open (the action is Tap Start), which confirms, then sends
  // the card's build (app-cards.js confirmTap); else Done's check when the action is close (its owner step or a published
  // release among them, docs/adr/2026-11-28-2345-a-done-wait-is-a-close-action.md), which confirms, then sends card-done
  // (docs/adr/2026-11-04-0158-a-card-whose-code-landed-stays-in-review-while-an-owner-step-remains.md,
  // docs/adr/2026-11-24-2330-a-cards-top-right-offers-the-owners-next-in-one-tap.md).
  const glyph = (path) => `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
  const CHECK = glyph('<path d="M20 6 9 17l-5-5"/>');
  const START = glyph('<path d="M8 5v14l11-7z"/>');
  const ownerNext = (it, links) => {
    const sending = (act) => (it.sending?.includes(act) ? SENDING : '');
    const button = (attrs, label, title, icon) => `<button type="button" class="ghost icon owner-done" ${attrs} aria-label="${label}" title="${esc(title)}">${icon}</button>`;
    // A tapped action the page cleared while its tap sends (ui-snapshot.js tapped) keeps its glyph, disabled.
    const action = it.action ?? it.resolved;
    if (action?.kind === ACTION_KIND.implement) return button(`data-confirm="implement" data-key="${esc(it.key)}"${sending('build')}`, 'Start', 'Start', START);
    if (action?.kind === ACTION_KIND.close) return button(`data-confirm="finish" data-key="${esc(it.key)}"${sending('finish')}`, 'Done', action.step ? `Done: ${globalThis.BoardUI.refWords(action.step, links)}` : it.release?.state === 'published' ? `Done: published ${it.release.version}` : 'Done', CHECK);
    return '';
  };

  // docs/adr/2026-11-17-1100-a-cards-menu-narrows-the-board-to-its-chain.md
  // A card's links, both ways (domain.mjs linkCards): its Parent and Children, which carry follow-ups, its Related to,
  // the cards it waits on (blockers) and the cards it blocks.
  const linksOf = (it) => [it.parent, ...(it.children || []), ...(it.related || []), ...(it.blockers || []), ...(it.blocks || [])].filter(Boolean).map((l) => l.key);
  const hasLinks = (it) => linksOf(it).length > 0;
  // The keys of root's chain, root included: its direct links, one hop. byKey maps a key to the card held; a link to a
  // card not held is in the chain.
  function linkedKeys(byKey, root) {
    const card = byKey.get(root);
    return new Set([root, ...(card ? linksOf(card) : [])]);
  }
  // The "…" at a card's top right, opening its menu (cardMenu); a card whose menu would be empty has none.
  const DOTS = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>';
  const moreButton = (it) => `<button type="button" class="ghost icon card-more" data-card-menu="${esc(it.key)}" aria-haspopup="menu" aria-expanded="false" aria-label="More" title="More">${DOTS}</button>`;
  // docs/adr/2026-12-14-1240-a-bumped-card-shows-an-orange-double-chevron.md
  // A bumped card's orange up arrow, between the lit bell and the "…", and the icon of the menu's Bump and Unbump.
  // Its tap, like the menu's Unbump, sends card-unbump {key} with no confirm (app-cards.js).
  const BUMP = iconText('arrow-to-bar', 'current', '');
  const bumpAttrs = (key, bumped, sending) => `data-card-bump="${esc(key)}"${bumped ? ' data-bumped' : ''}${sending ? SENDING : ''}`;
  const UNBUMP_WORDS = 'Bumped · tap to unbump';
  // A Bump on its way draws the arrow at once.
  const bumpButton = (it) => {
    const sending = it.sending?.includes('bump');
    return it.bumpedAt || sending ? `<button type="button" class="ghost icon card-bump" ${bumpAttrs(it.key, true, sending)} aria-label="${UNBUMP_WORDS}" title="${UNBUMP_WORDS}">${BUMP}</button>` : '';
  };
  // A card's Bump, an item of its "…" menu: app-cards.js sends card-bump {key} with no confirm, and on a bumped card
  // Unbump sends card-unbump {key}
  // (docs/adr/2026-10-29-1639-a-card-that-hasnt-started-can-be-bumped.md,
  // docs/adr/2026-11-03-0301-build-on-a-blocked-card-queues-it.md,
  // docs/adr/2026-11-17-1100-a-cards-menu-narrows-the-board-to-its-chain.md).
  const cardBumpItem = (key, bumped, sending = false) => `<button type="button" role="menuitem" ${bumpAttrs(key, bumped, sending)}>${BUMP}<span>${bumped ? 'Unbump' : 'Bump'}</span></button>`;
  // [A bell pushes every change on its task, and little else pushes](docs/adr/2026-12-20-2050-a-bell-pushes-every-change-on-its-task-and-little-else-pushes.md)
  // A task's bell or reminder (its bell, its remindWhen) as a lit bell on its card row, before the "…": blue and filled,
  // bare for the owner's bell, else labelled with the one event the reminder waits on. Its tap (app-cards.js) sends
  // card-bell {key, on: false}, taking off both. A card with neither draws no bell.
  const BELL = iconText('bell', 'current', '');
  const BELL_EVENTS = { done: "when it's done", 'needs-you': 'when it needs you' };
  const bellButton = (it) => {
    if (!it.bell && !it.remindWhen) return '';
    const label = !it.bell && BELL_EVENTS[it.remindWhen];
    const words = `Bell on${label ? ` · ${label}` : ''} · tap to cancel`;
    return `<button type="button" class="ghost icon card-bell" data-card-bell="${esc(it.key)}" data-on${it.sending?.includes('bell') ? SENDING : ''} aria-label="${esc(words)}" title="${esc(words)}">${BELL}${label ? `<span class="card-bell-label">${esc(label)}</span>` : ''}</button>`;
  };
  // The menu's Notify me sets the owner's bell on a card not Done; on a card with a bell or a reminder it reads checked,
  // Stop notifying me, and takes them off as the lit bell does.
  const bellItem = (it) => {
    const on = Boolean(it.bell || it.remindWhen);
    if (it.lane === 'done' && !on) return '';
    return `<button type="button" role="${on ? 'menuitemcheckbox' : 'menuitem'}"${on ? ' aria-checked="true"' : ''} data-card-bell="${esc(it.key)}"${on ? ' data-on' : ''}${it.sending?.includes('bell') ? SENDING : ''}>${BELL}<span>${on ? 'Stop notifying me' : 'Notify me'}</span></button>`;
  };
  // A card's menu (app-cards.js opens it): Bump or Unbump when it can be bumped, Notify me or Stop notifying me
  // (bellItem), Add reviewer (reviewersItem), then Linked when it has links, which narrows the board to its chain (app-search.js showLinked).
  const LINK = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>';
  // While the board is narrowed to this card's chain (narrowed is app-search.js linkedTo), the item reads on and its
  // tap ends the narrowing, as Unbump undoes Bump.
  const linkedItem = (key, narrowed) => {
    const on = narrowed?.key === key;
    return `<button type="button" role="${on ? 'menuitemcheckbox' : 'menuitem'}"${on ? ' aria-checked="true"' : ''} data-linked="${esc(key)}"${on ? ' data-on' : ''}>${LINK}<span>Linked</span></button>`;
  };
  // [A card adds extra reviewers from the hub's list](../../docs/adr/2026-12-18-1245-a-card-adds-extra-reviewers-from-the-hubs-list.md):
  // an unfinished card of a board that opens PRs (it.extraReviewers isn't null) takes extra reviewers, and Add reviewer
  // opens its Reviewers row's search (app-cards.js).
  const takesReviewers = (it) => Boolean(it.extraReviewers) && it.lane !== 'done';
  const PERSON = iconText('person', 'current', '');
  const reviewersItem = (key) => `<button type="button" role="menuitem" data-card-reviewers="${esc(key)}">${PERSON}<span>Add reviewer</span></button>`;
  function cardMenu(it, narrowed = null) {
    const bump = it.bumpable ? cardBumpItem(it.key, Boolean(it.bumpedAt), it.sending?.includes('bump')) : '';
    return bump + bellItem(it) + (takesReviewers(it) ? reviewersItem(it.key) : '') + (hasLinks(it) ? linkedItem(it.key, narrowed) : '');
  }
  // links: ui-links.js linkContext.
  function cardActions(it, links) {
    const buttons = ownerNext(it, links) + bellButton(it) + bumpButton(it) + (cardMenu(it) ? moreButton(it) : '');
    return `<div class="ask-actions">${buttons}</div>`;
  }

  // [A new ask has a Start while it waits](../../docs/adr/2026-12-23-2347-a-new-ask-has-a-start-while-it-waits.md)
  // The Start of a New strip row (ui-cards.js newEntry), → {button, line}: the header's glyph, left of the row's trash
  // or X, gray until the task has its Start and orange from the tap on, and the state words a Start on its way adds.
  // Given is stored: a waiting ask's ask.start, an unsent New task's quick, a created row's task staged, ready or past
  // Todo. e.tap is the outbox's Start for the row, {sendId, state} (app-threads.js startingOf). A row whose entry
  // carries none of these, a Slack ask's, a hub's, another board's question, has no button.
  const ASK_START = START.replace('<svg width="16" height="16"', '<svg width="18" height="18"');
  const startedOn = (it) => it.lane !== 'todo' || ['staging', 'ready'].includes(it.storedPhase);
  function askStart(e) {
    const it = e.made;
    const given = it ? startedOn(it) : e.unsent ? e.quick : e.ask?.start;
    const failed = e.tap?.state === 'failed' && !given;
    const line = failed ? `<span class="not-sent">not started</span>${globalThis.BoardUI.sendAgain(e.tap.sendId, 'Dismiss, the task stays')}`
      : e.tap?.state === 'held' && !e.unsent ? '<span class="held">waiting for the host</span>' : '';
    if (e.deleting || it?.lane === 'done' || given === undefined) return { button: '', line: e.into ? line : '' };
    const sending = e.tap && e.tap.state !== 'failed';
    const on = given || sending;
    const label = given && !sending ? 'Start given' : 'Start';
    const tap = on ? (sending ? SENDING : ' aria-disabled="true"') : it ? ` data-confirm="implement" data-key="${esc(e.key)}"` : ` data-ask-start="${esc(e.id)}"`;
    return { button: `<button type="button" class="ghost icon ask-start${on ? ' owner-done' : ''}"${tap} aria-label="${label}" title="${label}">${ASK_START}</button>`, line };
  }

  // [A block says what ends it](../../docs/adr/2026-12-24-1115-a-block-says-what-ends-it.md)
  // Whether a card with no owner's block has an Unblock for its condition. The outbox draws the condition put on or gone
  // at once (ui-snapshot.js tapped), so while a tap sends its own button stays, disabled: Block for one put on, Unblock
  // for one cleared.
  const untilUnblocks = (it) => Boolean(it.sending?.includes('resume') || (it.condition && !it.sending?.includes('hold')));

  Object.assign(globalThis.BoardUI, { untilUnblocks, linkedKeys, hasLinks, takesReviewers, cardMenu, cardActions, cardBumpItem, LINK, askStart });
})();
