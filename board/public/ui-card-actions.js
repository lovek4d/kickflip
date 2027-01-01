// What a tap changes on a card: its lane icon, its PR, reviewer and tag chips, and its top right with its "…" menu: the
// owner's next glyph, the lit bell, a bumped card's up arrow, the bolt of one on Force run, the "…", and the menu's items, with the links the menu's
// Linked narrows to. Needs ui.js, ui-links.js, ui-enums.js and ui-progress-bar.js; load it before ui-cards.js.
(function () {
  const { esc, badge, clock, record, iconText, ACTION_KIND, PR_STATE, SENDING, triesNow, markClass, markAttrs, markRole, attrsHtml } = globalThis.BoardUI;

  // [A tap moves its task at once and pulses until it's saved](../../docs/adr/2026-12-26-1130-a-tap-moves-its-task-at-once-and-pulses-until-its-saved.md)
  // Whether the button for act waits: its own tap is on its way (ui-snapshot.js tapped's sending), a Block's for Unblock
  // and the other way round, or one that moves the task, as the board refuses a tap drawn before a move it has since made.
  const MOVING = ['finish', 'reopen', 'build', 'cancel'];
  const BLOCKING = ['hold', 'resume'];
  const tapBusy = (it, act) => Boolean(it?.sending?.some((a) => a === act || MOVING.includes(a) || (BLOCKING.includes(a) && BLOCKING.includes(act))));
  const openPR = (it) => it.pr?.state === 'OPEN';
  // A card's lane icon, which pulses in its own shape while a tap of the task's state, or a reviewer's where no open PR
  // has a chip for it, is on its way.
  function laneIcon(it) {
    const trying = it.trying ?? {};
    const mark = trying.state ?? (openPR(it) ? null : Object.entries(trying).find(([at]) => at.startsWith('reviewer '))?.[1]);
    if (!mark) return `<span class="status ${it.lane}"></span>`;
    return `<span class="status ${it.lane} ${markClass({ ...mark, off: false })}"${attrsHtml({ ...markRole(mark), ...markAttrs(mark) })}></span>`;
  }

  // The PR badge is the one place a PR's state and CI show: its mark and tone, with the state and the CI in its title
  // (docs/adr/2026-11-14-1600-a-prs-one-badge-shows-draft-ready-by-ci-or-merged.md): draft grey ●, ready by CI orange ●,
  // red ✗ or green ✓, merged purple ✓, closed grey ✗. A card with several PRs shows a badge for each, in its order
  // (docs/adr/2026-11-03-1904-a-card-holds-several-prs-across-repos.md).
  const READY_BY_CI = { pass: { tone: 'ready', mark: ' ✓' }, none: { tone: 'ready', mark: ' ✓' }, fail: { tone: 'danger', mark: ' ✗' }, pending: { tone: 'notice', mark: ' ●' } };
  const PR_LOOK = {
    [PR_STATE.draft]: { tone: 'quiet', mark: ' ●', label: 'Draft' },
    [PR_STATE.merged]: { tone: 'merged', mark: ' ✓', label: 'Merged' },
    [PR_STATE.closed]: { tone: 'quiet', mark: ' ✗', label: 'Closed' },
  };
  const checks = (n) => `${n} check${n === 1 ? '' : 's'}`;
  const ciWords = (c) => !c ? '' : { pass: 'CI passed', none: 'no CI checks', fail: `CI failing: ${checks(c.fail)}`, pending: `CI waiting: ${c.pending} of ${checks(c.total)}` }[c.state] || '';
  // A PR's short name, its repo's name and number: kickflip#6.
  const prName = (pr) => `${(pr.url.match(/github\.com\/[^/]+\/([^/]+)\//) || [])[1] || ''}#${pr.number}`;
  // mark: the tap on its way for the card's PRs, on the badge of each it is for. While it retries the badge is no link.
  function prChip(pr, mark) {
    const open = pr.status === PR_STATE.open;
    const look = open ? { ...(READY_BY_CI[pr.checks?.state] || READY_BY_CI.pending), label: 'Ready' } : PR_LOOK[pr.status] || { tone: 'quiet', mark: '', label: '' };
    const ci = ciWords(pr.checks) || (open ? 'CI not read yet' : '');
    // docs/adr/2026-11-09-1626-gh-refuses-while-githubs-hourly-limit-holds.md: while GitHub's limit holds the hub's check
    // (pr.limited, its reset), the badge dims and its title says when it resets.
    const note = pr.limited ? `GitHub rate limited, resets at ${clock(new Date(pr.limited))}` : '';
    const title = [look.label, ci, note].filter(Boolean).join(' · ');
    const dim = pr.limited ? { 'data-limited': '' } : {};
    const name = prName(pr);
    const external = { target: '_blank', rel: 'noopener' };
    // stacked: its place among the PRs of a big build, which merge in that order.
    const html = `${esc(name)}${pr.stacked ? ` · ${pr.stacked.n} of ${pr.stacked.of}` : ''}${look.mark}`;
    if (mark?.status === pr.status) {
      return badge(look.tone, html, { cls: markClass(mark), ...(triesNow(mark) ? {} : { href: pr.url }), attrs: { ...(triesNow(mark) ? markRole(mark) : external), ...markAttrs(mark, `${name}: ${title}`), ...dim } });
    }
    const label = look.label ? { title, attrs: { ...external, 'aria-label': `${name}: ${title}`, ...dim } } : { title: note || undefined, attrs: { ...external, ...dim } };
    return badge(look.tone, html, { href: pr.url, ...label });
  }
  const prChips = (it) => (it.prs || []).map((pr) => prChip(pr, it.trying?.prs)).join('');

  // docs/adr/2026-12-15-1720-a-list-on-the-board-shows-every-entry.md: all of a card's tags as chips right of its
  // ticket badge, one coming off too until the board has it. An archived tag (it.archivedTags, the card's tags the board
  // archived) is drawn grey.
  const tagMark = (it, name) => it.trying?.[`tag ${name.toLowerCase()}`];
  function tagChips(it) {
    return (it.tagsDrawn ?? it.tags ?? []).map((name) => {
      const mark = tagMark(it, name);
      const cls = ['tag-chip', (it.archivedTags || []).includes(name) && 'archived', mark && markClass(mark)].filter(Boolean).join(' ');
      return `<span class="${cls}" role="button" tabindex="0"${triesNow(mark) ? '' : ` data-tag-filter="${esc(name)}"`}${attrsHtml(mark ? markAttrs(mark) : { title: name })}>${esc(name)}</span>`;
    }).join('');
  }

  // docs/adr/2026-11-12-1400-a-chip-per-pr-reviewer-and-git-approved-waits-for-githubs-decision.md: gray ● pending,
  // orange ● commented, red ✗ changes, green ✓ approved.
  const REVIEW = {
    approved: { tone: 'ready', mark: '✓', label: 'approved' },
    changes: { tone: 'danger', mark: '✗', label: 'asked for changes' },
    commented: { tone: 'notice', mark: '●', label: 'commented' },
    sent: { tone: 'quiet', mark: '●', label: 'sent, not reviewed yet' },
    unsent: { tone: 'quiet', mark: '●', label: 'not sent yet' },
  };
  const reviewAge = (rv) => {
    const days = rv?.since ? Math.floor((Date.now() - new Date(rv.since).getTime()) / 86400000) : 0;
    return days >= 1 ? ` ${days}d` : '';
  };
  const reviewerMark = (it, name) => it.trying?.[`reviewer ${name}`];
  // docs/adr/2026-11-06-1547-a-cards-pr-badges-stay-once-added.md: a PR no longer open keeps its reviewer chips at their
  // last state, gray.
  const keeps = (pr) => pr?.status === PR_STATE.merged || pr?.status === PR_STATE.closed;
  // A chip per person on the PR: the card's reviewers, one coming off among them until the board has it, then each other
  // GitHub login that reviewed it, Codex's bot among them.
  function reviewChips(it) {
    const live = openPR(it);
    if (!live && !keeps(it.pr)) return '';
    const mine = ((live && it.reviewersDrawn) || it.reviewers || []).map((r) => {
      const rv = record(it.review, r);
      const s = REVIEW[rv?.state || 'unsent'];
      const age = live ? reviewAge(rv).trim() : '';
      const mark = live && reviewerMark(it, r);
      return badge(live ? s.tone : 'quiet', `${esc(rv?.github || r)}${age ? ` (${age})` : ''} ${s.mark}`,
        mark ? { cls: markClass(mark), attrs: { ...markRole(mark), ...markAttrs(mark) } } : { title: `${r}${rv?.github ? ` (${rv.github})` : ''}: ${s.label}` });
    });
    const others = (it.otherReviews || []).map(({ github, state }) => {
      const s = REVIEW[state];
      return badge(live ? s.tone : 'quiet', `${esc(github)} ${s.mark}`, { title: `${github} (not a board reviewer): ${s.label}` });
    });
    return [...mine, ...others].join('');
  }

  // A card's top right holds one bare orange glyph for the owner's next, before its "…", following the card's action (the
  // action flag): Start while the orchestrator's offer is open (the action is Tap Start), which confirms, then sends
  // the card's build (app-cards.js confirmTap); else Done's check when the action is close (its owner step or a published
  // release among them, docs/adr/2026-11-28-2345-a-done-wait-is-a-close-action.md), which confirms, then sends card-done
  // (docs/adr/2026-11-04-0158-a-card-whose-code-landed-stays-in-review-while-an-owner-step-remains.md,
  // docs/adr/2026-11-24-2330-a-cards-top-right-offers-the-owners-next-in-one-tap.md). An action of reviewer holds a person,
  // whose tap is the menu's Add reviewer.
  const glyph = (path) => `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
  const CHECK = glyph('<path d="M20 6 9 17l-5-5"/>');
  const START = glyph('<path d="M8 5v14l11-7z"/>');
  const ownerNext = (it, links) => {
    const button = (act, label, title, icon) => `<button type="button" class="ghost icon owner-done" data-confirm="${act}" data-key="${esc(it.key)}" aria-label="${label}" title="${esc(title)}">${icon}</button>`;
    const { action } = it;
    if (action?.kind === ACTION_KIND.implement) return button('implement', 'Start', 'Start', START);
    if (action?.kind === ACTION_KIND.close) return button('finish', 'Done', action.step ? `Done: ${globalThis.BoardUI.refWords(action.step, links)}` : it.release?.state === 'published' ? `Done: published ${it.release.version}` : 'Done', CHECK);
    if (action?.kind === ACTION_KIND.reviewer) return `<button type="button" class="ghost icon owner-done" data-card-reviewers="${esc(it.key)}" aria-label="Add reviewer" title="Add reviewer">${PERSON}</button>`;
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
  // Its tap, like the menu's Unbump, unbumps with no confirm (app-cards.js). One coming off stays, grey, till it is saved,
  // and its tap bumps again.
  const BUMP = iconText('arrow-to-bar', 'current', '');
  const bumpAttrs = (key, bumped) => `data-card-bump="${esc(key)}"${bumped ? ' data-bumped' : ''}`;
  // An icon's classes and words while its tap is on its way (mark), or its words when none is.
  const iconMark = (cls, mark, words) => [mark ? `${cls} ${markClass(mark)}` : cls, attrsHtml(mark ? markAttrs(mark) : { 'aria-label': words, title: words })];
  // [What blocks a bumped task gets a soft bump](../../docs/adr/2026-12-30-2234-what-blocks-a-bumped-task-gets-a-soft-bump.md)
  // A soft-bumped card's is an outline that names the bumped tasks it blocks, and its tap gives the card its own bump.
  const SOFT_BUMP = iconText('arrow-to-bar-outline', 'current', '');
  const softBumpWords = (bumps) => {
    const refs = bumps.map((b) => b.ref);
    return `Soft bump: blocks ${[refs.slice(0, -1).join(', '), refs.at(-1)].filter(Boolean).join(' and ')}, which ${refs.length > 1 ? 'are' : 'is'} bumped · tap to bump`;
  };
  const bumpButton = (it) => {
    const mark = it.trying?.bump;
    const soft = !it.bumpedAt && !mark && it.softBumps;
    if (!it.bumpedAt && !mark && !soft) return '';
    const [cls, said] = iconMark('card-bump', mark, soft ? softBumpWords(soft) : 'Bumped · tap to unbump');
    return `<button type="button" class="ghost icon ${cls}" ${bumpAttrs(it.key, Boolean(it.bumpedAt))}${said}>${soft ? SOFT_BUMP : BUMP}</button>`;
  };
  // A card's Bump, an item of its "…" menu: app-cards.js sends card-bump {key} with no confirm, and on a bumped card
  // Unbump sends card-unbump {key}
  // (docs/adr/2026-10-29-1639-a-card-that-hasnt-started-can-be-bumped.md,
  // docs/adr/2026-11-03-0301-build-on-a-blocked-card-queues-it.md,
  // docs/adr/2026-11-17-1100-a-cards-menu-narrows-the-board-to-its-chain.md).
  const cardBumpItem = (key, bumped) => `<button type="button" role="menuitem" ${bumpAttrs(key, bumped)}>${BUMP}<span>${bumped ? 'Unbump' : 'Bump'}</span></button>`;
  // [Force run runs one task past every hold but the limit itself](../../docs/adr/2026-12-29-1400-force-run-runs-one-task-past-every-hold-but-the-limit.md)
  // The orange bolt of a card on Force run, bare, between the up arrow and the "…". Its tap, like the menu's Turn off
  // Force run, turns it off with no confirm (app-cards.js). One coming off stays, grey, till it is saved, and its tap
  // keeps it on.
  const BOLT = iconText('bolt', 'current', '');
  const forceAttrs = (it) => `data-card-force="${esc(it.key)}"${it.forcedAt ? ' data-on' : ''}`;
  const forceButton = (it) => {
    const mark = it.trying?.force;
    if (!it.forcedAt && !mark) return '';
    const [cls, said] = iconMark('card-force', mark, 'Force run on · tap to turn off');
    return `<button type="button" class="ghost icon ${cls}" ${forceAttrs(it)}${said}>${BOLT}</button>`;
  };
  // The menu's item for it, under Bump.
  const forceItem = (it) => `<button type="button" role="menuitem" ${forceAttrs(it)}>${BOLT}<span>${it.forcedAt ? 'Turn off Force run' : 'Force run'}</span></button>`;
  // [A bell pushes every change on its task, and little else pushes](docs/adr/2026-12-20-2050-a-bell-pushes-every-change-on-its-task-and-little-else-pushes.md)
  // A task's bell or reminder (its bell, its remindWhen) as a lit bell on its card row, before the "…": blue and filled,
  // bare for the owner's bell, else labelled with the one event the reminder waits on. Its tap (app-cards.js) takes off
  // both. One coming off stays, a grey outline with its label, till that is saved, and its tap keeps it. A card with
  // neither draws no bell.
  const BELL = iconText('bell', 'current', '');
  const BELL_EVENTS = { done: "when it's done", 'needs-you': 'when it needs you' };
  const bellButton = (it) => {
    const mark = it.trying?.bell;
    const on = Boolean(it.bell || it.remindWhen);
    if (!on && !mark) return '';
    const label = !it.bell && BELL_EVENTS[it.remindWhen ?? mark?.reminder];
    const [cls, said] = iconMark('card-bell', mark, `Bell on${label ? ` · ${label}` : ''} · tap to cancel`);
    return `<button type="button" class="ghost icon ${cls}" data-card-bell="${esc(it.key)}"${on ? ' data-on' : ''}${said}>${BELL}${label ? `<span class="card-bell-label">${esc(label)}</span>` : ''}</button>`;
  };
  // The menu's Notify me sets the owner's bell on a card not Done; on a card with a bell or a reminder it reads checked,
  // Stop notifying me, and takes them off as the lit bell does.
  const bellItem = (it) => {
    const on = Boolean(it.bell || it.remindWhen);
    if (it.lane === 'done' && !on) return '';
    return `<button type="button" role="${on ? 'menuitemcheckbox' : 'menuitem'}"${on ? ' aria-checked="true"' : ''} data-card-bell="${esc(it.key)}"${on ? ' data-on' : ''}>${BELL}<span>${on ? 'Stop notifying me' : 'Notify me'}</span></button>`;
  };
  // A card's menu (app-cards.js opens it): Bump or Unbump when it can be bumped, and Force run
  // (forceItem) under it, Notify me or Stop notifying me
  // (bellItem), Add reviewer (reviewersItem), then Linked when it has links, which narrows the board to its chain (app-search.js showLinked).
  const LINK = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>';
  // While the board is narrowed to this card's chain (narrowed is app-search.js linkedTo), the item reads on and its
  // tap ends the narrowing, as Unbump undoes Bump.
  const linkedItem = (key, narrowed) => {
    const on = narrowed?.key === key;
    return `<button type="button" role="${on ? 'menuitemcheckbox' : 'menuitem'}"${on ? ' aria-checked="true"' : ''} data-linked="${esc(key)}"${on ? ' data-on' : ''}>${LINK}<span>Linked</span></button>`;
  };
  // [A card adds extra reviewers from the hub's list](../../docs/adr/2026-12-18-1245-a-card-adds-extra-reviewers-from-the-hubs-list.md):
  // an unfinished card of a board that opens PRs (it.extraReviewers isn't null) takes reviewers, and Add reviewer
  // opens its Reviewers row's search (app-cards.js).
  const takesReviewers = (it) => Boolean(it.extraReviewers) && it.lane !== 'done';
  const PERSON = iconText('person', 'current', '');
  const reviewersItem = (key) => `<button type="button" role="menuitem" data-card-reviewers="${esc(key)}">${PERSON}<span>Add reviewer</span></button>`;
  function cardMenu(it, narrowed = null) {
    const bump = it.bumpable ? cardBumpItem(it.key, Boolean(it.bumpedAt)) + forceItem(it) : '';
    return bump + bellItem(it) + (takesReviewers(it) ? reviewersItem(it.key) : '') + (hasLinks(it) ? linkedItem(it.key, narrowed) : '');
  }
  // links: ui-links.js linkContext.
  function cardActions(it, links) {
    const buttons = ownerNext(it, links) + bellButton(it) + bumpButton(it) + forceButton(it) + (cardMenu(it) ? moreButton(it) : '');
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
    const line = e.tap && (e.tap.state !== 'sending' || e.tap.back) && !given ? globalThis.BoardUI.sendState(e.tap, 'start') : '';
    if (e.deleting || it?.lane === 'done' || given === undefined) return { button: '', line: e.into ? line : '' };
    const sending = e.tap && e.tap.state !== 'refused' && !e.tap.back;
    const on = given || sending;
    const label = given && !sending ? 'Start given' : 'Start';
    const tap = on ? (sending ? SENDING : ' aria-disabled="true"') : it ? ` data-confirm="implement" data-key="${esc(e.key)}"` : ` data-ask-start="${esc(e.id)}"`;
    return { button: `<button type="button" class="ghost icon ask-start${on ? ' owner-done' : ''}"${tap} aria-label="${label}" title="${label}">${ASK_START}</button>`, line };
  }

  Object.assign(globalThis.BoardUI, { tapBusy, laneIcon, prName, prChips, tagMark, tagChips, REVIEW, reviewAge, reviewerMark, reviewChips, linkedKeys, hasLinks, takesReviewers, cardMenu, cardActions, cardBumpItem, LINK, startedOn, askStart });
})();
