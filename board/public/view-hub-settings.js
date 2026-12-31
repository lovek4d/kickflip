// HubSettings: summary rows open centred settings modals ([hub settings open as modals](docs/adr/2026-11-01-1221-hub-settings-open-as-modals.md)), using
// settingsView's words from GET /_hub/api/settings. Linear's key and Slack open the same modal from the button on their Integrations rows (view-hub.js),
// with no summary row of their own ([Linear and Slack keys open in modals from their Integrations rows](docs/adr/2026-11-09-2230-linear-and-slack-keys-open-in-modals-from-their-integrations-rows.md)); Slack's
// says how Claude's Slack connector answers the hub, its row ending in Turn on Slack or Turn off, one place, posting to
// /_hub/settings/slack, with Retry, posting to /_hub/settings/slack-retry, while the Slack poll is backed off; then, while
// Slack is on, holds its PR state reactions and signature (slack-emoji.js). Pause hub, first, posts to /_hub/settings/hub-pause. Push notifications posts to
// /_hub/settings/notifications. The Reminders row
// opens a sheet stacked on the modal, each reminder's Cancel posting to /_hub/settings/reminders. Overnight work's
// nightly time posts to /_hub/settings/nightly, its review digest time to /_hub/settings/digest, its job toggles to /_hub/settings/overnight, and saves at once, as Linear's key does through linear-key.js, which Done
// never waits for. The rules editor saves through POST /_hub/settings/rules
// and keeps what is typed and not yet saved as drafts on the hub. The data refreshes on the hub's signal while nothing is being edited (hub-kit.js live).
// A Closed boards row opens that board's detail sheet, stacked on the modal. Its Reopen confirms; its Delete opens a
// sheet over it asking for the board's title typed exactly. Each then posts to /_hub/reopen-board or /_hub/delete-board
// (changes.js) while the row reads reopening… or deleting…; a refusal shows under the row
// (docs/adr/2026-11-18-2300-a-closed-board-can-be-deleted.md,
// docs/adr/2026-12-02-1400-closing-a-board-is-a-press-and-hold-and-deleting-one-asks-its-name.md).
// Devices holds Push notifications and Reminders, then lists every device, its notifications under it, and the blocked
// ones from GET /_hub/devices, read again with each refresh. A device's Notifications toggle posts to
// /_hub/devices/<id>/notifications; Remove, after a confirm under its row, sends DELETE /_hub/devices/<id>, and Unblock
// DELETE /_hub/blocked/<key>. Its last row's Show PIN opens Sign in a device (view-hub.js)
// (docs/adr/2026-11-19-0130-a-device-signs-in-with-a-60-second-pin-and-three-misses-block-it.md).
(function () {
  // The last data, which a return to the view paints at once.
  let last = null;
  const { esc } = HubUI;

  const { durationPicker } = HubKit;
  // Pause hub (docs/adr/2026-11-05-1849-pause-board-and-pause-hub-pause-new-work-by-hand.md), gray as every paused status.
  const pauseRow = (p) => durationPicker({ id: 'pauseHub', title: 'Pause hub', icon: HubUI.tile('pause', 'var(--color-quiet)'),
    action: '/_hub/settings/hub-pause', name: 'pause', choices: p.choices, on: p.on, button: 'Resume' });
  // What belongs to no one device, over the list of them: the hub's own notifications switch and the Reminders row.
  function hubRows(d) {
    const { tile } = HubUI;
    const onRow = `<form class="row field" method="post" action="/_hub/settings/notifications">${tile('power', d.on.on ? 'var(--color-success)' : 'var(--color-quiet)')}<label class="body"><span class="text"><span class="title">Push notifications</span><span class="sub">${esc(d.on.sub)}</span></span><input type="checkbox" name="value" value="on" class="toggle" id="notifyOn" data-confirm="${esc(d.on.confirm)}"${d.on.on ? ' checked' : ''}></label></form>`;
    const reminders = d.reminders.summary ? `<span class="sub">${esc(d.reminders.summary)}</span>` : '';
    const remindersRow = `<button type="button" class="row" data-reminders-open aria-haspopup="dialog">${tile('clock', 'var(--color-info)')}<span class="body"><span class="text"><span class="title">Reminders</span>${reminders}</span><span class="chev" aria-hidden="true">›</span></span></button>`;
    return `${onRow}\n${remindersRow}`;
  }

  // docs/adr/2026-11-27-1500-hub-settings-lists-and-cancels-every-reminder.md
  // The Reminders sheet: a group per board and the hub's timed ones last, each row a Cancel posting its id, or its route and
  // key, to /_hub/settings/reminders.
  function remindersRows(r) {
    const { tile } = HubUI;
    const cancel = (c) => Object.entries(c).map(([name, value]) => `<input type="hidden" name="${name}" value="${esc(value)}">`).join('');
    const row = (x) => `<form class="row" method="post" action="/_hub/settings/reminders">${cancel(x.cancel)}${tile(x.timed ? 'clock' : 'bell', x.timed ? 'var(--color-info)' : 'var(--accent)')}<span class="body"><span class="text"><span class="title">${esc(x.title)}</span><span class="sub">${esc(x.sub)}</span></span><button class="btn quiet" aria-label="Cancel ${esc(x.title)}">Cancel</button></span></form>`;
    if (!r.groups.length) return `<div class="note"><b>${esc(r.empty.title)}</b> ${esc(r.empty.sub)}</div>`;
    return `<p class="note">${esc(r.note)}</p>${r.groups.map((g) => `<h2 class="label">${esc(g.title)}</h2><div class="group">${g.rows.map(row).join('')}</div>`).join('')}`;
  }

  // Overnight work ([One nightly time replaces quiet hours, and pushes go only unseen](../../docs/adr/2026-12-09-0514-one-nightly-time-replaces-quiet-hours-and-pushes-go-only-unseen.md),
  // docs/adr/2026-11-15-0700-quiet-hours-list-the-overnight-work-each-job-on-by-default.md): the nightly time and the
  // review digest time, each saved once its picker closes, the muted cadence hint, then a row per job with its last
  // run and a toggle posting to /_hub/settings/overnight. An off row greys. A time whose form's action is in cleared, one
  // emptied and left, draws empty and says what it needs.
  const RUN_COLOURS = { ok: 'var(--color-success)', failed: 'var(--color-danger)', never: 'var(--color-quiet)', off: 'var(--color-quiet)' };
  function nightlyRows(n, cleared) {
    const { tile } = HubUI;
    const timeRow = (t, action, icon) => {
      const empty = cleared.has(action);
      return `<form class="row field" method="post" action="${action}">${tile(icon, 'var(--accent)')}<label class="body"><span class="text"><span class="title">${esc(t.title)}</span><span class="sub">${esc(t.sub)}</span>${empty ? '<span class="sub">Needs a time · still using the saved one.</span>' : ''}</span><input type="time" name="at" value="${empty ? '' : esc(t.at)}"${empty ? ' data-emptied' : ''} required data-autosave></label></form>`;
    };
    const time = timeRow(n, '/_hub/settings/nightly', 'moon') + timeRow(n.digest, '/_hub/settings/digest', 'slack');
    const run = (last) => `<span class="sub run ${last.tone}">${last.href ? `<a href="${esc(last.href)}">${esc(last.text)}</a>` : esc(last.text)}</span>`;
    const job = (j) => `<form class="row field${j.on ? '' : ' off'}" method="post" action="/_hub/settings/overnight"><input type="hidden" name="job" value="${esc(j.id)}">${tile(j.icon, RUN_COLOURS[j.last.tone])}<label class="body"><span class="text"><span class="title">${esc(j.title)}</span><span class="sub">${esc(j.sub)}</span>${run(j.last)}</span><input type="checkbox" name="value" value="on" class="toggle" aria-label="${esc(j.title)}" data-submit${j.on ? ' checked' : ''}></label></form>`;
    return `<div class="group">${time}</div><p class="quiet-hint">${esc(n.hint)}</p><h2 class="label">Jobs</h2><div class="group">${n.jobs.map(job).join('')}</div>`;
  }

  // A closed board's row: a button opening its detail sheet, reading reopening… or deleting… while that is on its way
  // (changes.js), and disabled meanwhile.
  const closing = (route) => `closed ${route}`;
  function closedRow(b) {
    const act = globalThis.BoardUI.changes.of(closing(b.route))?.value;
    const sub = act ? `${act === 'delete' ? 'deleting' : 'reopening'}…` : `/${esc(b.route)}`;
    return `<button type="button" class="row" data-closed-open="${esc(b.route)}" aria-haspopup="dialog"${act ? ' disabled' : ''}><span class="body"><span class="text"><span class="title">${esc(b.title)}</span><span class="sub">${sub}</span></span><span class="chev" aria-hidden="true">›</span></span></button>`;
  }
  // A closed board's detail sheet: where it lived and when it closed, then Reopen and a red Delete.
  const closedDetail = (b) => `<div class="group">${HubUI.row({ title: 'Route', trail: `<span class="muted">/${esc(b.route)}</span>` })}${b.closedAt ? HubUI.row({ title: 'Closed', trail: `<span class="muted">${esc(BoardUI.cardTime(b.closedAt))}</span>` }) : ''}${b.repo ? HubUI.row({ title: 'Repo', sub: esc(b.repo) }) : ''}</div>`
    + `<div class="closed-actions"><button class="btn" type="button" data-closed-reopen="${esc(b.route)}">Reopen</button><button class="btn danger" type="button" data-closed-delete="${esc(b.route)}">Delete</button></div>`;
  const reopenConfirm = (b) => `Reopen ${b.title}? /${b.route} and its port are taken back, and the hub starts its orchestrator when something waits on it.`;
  // What the Delete sheet says goes and stays.
  const deleteWords = (b) => `<p><b>Goes:</b> its closed entry, freeing /${esc(b.route)} and its port; its site folder with its tasks, threads, notes and visuals; its builders’ worktrees and local branches; and its clone in the hub’s repos folder unless another board uses it.</p><p><b>Kept:</b> your own repo folder, anything another board still uses, and GitHub’s issues, PRs and branches.</p><p class="muted small">This can’t be undone and touches no GitHub data.</p>`;

  // docs/adr/2026-11-19-0130-a-device-signs-in-with-a-60-second-pin-and-three-misses-block-it.md
  // docs/adr/2026-11-19-0630-the-pin-page-signs-in-at-the-eighth-digit-and-devices-holds-sign-in-a-device.md
  // docs/adr/2026-12-30-1830-notifications-belong-to-a-device.md
  // Devices (GET /_hub/devices): each device, its browser and when it signed in and was last seen, with its
  // Notifications as a leaf under it, a line saying whether they are on and a toggle. This device comes first, tagged,
  // with Test beside its toggle while on and no Remove. One that never turned them on can only do so itself, so its
  // toggle is off for good from here. Remove asks under its row first; confirmed, it reads removing… until the hub
  // answers. Then Blocked devices, a row per client its third wrong PIN blocked, at its last try, whose Unblock reads
  // Unblocking… until the hub answers; then the Sign in a device row, whose Show PIN opens view-hub.js's PIN dialog
  // over this modal.
  const removal = (id) => `device ${id}`;
  const unblocking = (key) => `blocked ${key}`;
  // Why this device can't have notifications, by hub-kit.js device's state: its word, the word's colour and what to do.
  const CANT = {
    blocked: (why) => ['down', 'Blocked', why],
    install: () => ['wait', 'Add to Home Screen', 'Tap Share, then Add to Home Screen, and open Claude from there to turn on notifications.'],
    unsupported: () => ['off', 'Off', 'This browser can’t take notifications.'],
  };
  // here is hub-kit.js device's state, which only this device's row reads.
  const cant = (d, here) => (d.me && here ? CANT[here.kind]?.(here.why) : undefined);
  const notified = (d, here) => Boolean(d.push?.on) && !cant(d, here);
  // hubOn: whether Push notifications is on. here: as above. turningOn: this device's are being turned on.
  // tested: Test's own word once tapped, or null while it sends.
  function leafOf(d, { hubOn, here, turningOn, tested }) {
    const on = notified(d, here);
    const [tone, word, more] = cant(d, here)
      ?? (d.me && here?.kind === 'failed' ? ['down', 'Could not turn on notifications', here.why]
        : on ? (hubOn ? ['ok', 'On'] : ['off', 'On, but off for every device'])
        : ['off', 'Off', d.me || d.push ? '' : 'Turn on from that device.']);
    const stuck = Boolean(cant(d, here)) || (!d.me && !d.push);
    const test = d.me && on ? `<button type="button" class="btn quiet" data-device-test${tested === null ? globalThis.BoardUI.BUSY : ''}>${esc(tested || 'Test')}</button>` : '';
    const waits = d.me && turningOn;
    return `<div class="row dev-leaf"><span class="body"><span class="text"><span class="title">Notifications</span><span class="sub"><span class="st ${tone}">${esc(word)}</span>${more ? ` · ${esc(more)}` : ''}</span></span></span>${test}${waits ? '<span class="try-spin toggle-spin" aria-hidden="true"></span>' : ''}`
      + `<input type="checkbox" class="toggle" data-device-push="${esc(d.id)}" aria-label="Notifications on ${esc(d.name)}"${on || waits ? ' checked' : ''}${stuck || waits ? ' disabled' : ''}></div>`;
  }
  function deviceRows({ devices, blocked }, confirming, shown) {
    const { ago, changes } = globalThis.BoardUI;
    const row = (d) => {
      const busy = changes.of(removal(d.id));
      const remove = d.me ? '' : `<button type="button" class="btn quiet danger" data-device-remove="${esc(d.id)}"${busy ? ' disabled' : ''}>${busy ? 'Removing…' : 'Remove'}</button>`;
      const ask = confirming === d.id && !busy ? `<div class="row device-confirm"><span>Remove <b>${esc(d.name)}</b>? ${d.signedIn ? 'It signs out on its next request, and its notifications go with it.' : 'Its notifications go.'}</span><button type="button" class="btn quiet" data-device-cancel>Cancel</button><button type="button" class="btn danger" data-device-confirm="${esc(d.id)}">Remove</button></div>` : '';
      const sub = [d.browser, d.signedIn ? `signed in ${ago(d.at)}` : 'Not signed in with a PIN', `seen ${ago(d.seen)}`].filter(Boolean).join(' · ');
      return `<div class="dev"><div class="row dev-head"><span class="body"><span class="text"><span class="title">${esc(d.name)}${d.me ? '<span class="device-tag">This device</span>' : ''}</span><span class="sub">${esc(sub)}</span></span></span>${remove}</div>${leafOf(d, shown)}${ask}</div>`;
    };
    const blockedRow = (b) => {
      const sub = [b.name && b.ip, `last tried ${ago(b.at)}`].filter(Boolean).join(' · ');
      const busy = changes.of(unblocking(b.key));
      const unblock = `<button type="button" class="btn quiet" data-device-unblock="${esc(b.key)}"${busy ? ' disabled' : ''}>${busy ? 'Unblocking…' : 'Unblock'}</button>`;
      return `<div class="row"><span class="body"><span class="text"><span class="title">${esc(b.name || b.ip)}</span><span class="sub">${esc(sub)}</span></span></span>${unblock}</div>`;
    };
    return `<h2 class="label">Devices</h2><div class="group device-list">${devices.map(row).join('')}</div>`
      + '<p class="note">Removing a device signs it out and takes its notifications with it; it needs a new PIN to come back.</p>'
      + '<h2 class="label">Blocked devices</h2>'
      + (blocked.length ? `<p class="note">Three wrong PINs block a device. Unblock lets it try a PIN again.</p><div class="group blocked-list">${blocked.map(blockedRow).join('')}</div>`
        : '<p class="note blocked-none">No blocked devices. A device that gets its PIN wrong three times lands here.</p>')
      + '<h2 class="label">Sign in a device</h2><div class="group pin-row"><div class="row"><span class="body"><span class="text"><span class="title">Sign in a device</span><span class="sub">Show a PIN to type on the new device</span></span></span><button type="button" class="btn" data-pin-open aria-haspopup="dialog">Show PIN</button></div></div>';
  }

  const sections = [['pause', 'Pause hub'], ['devices', 'Devices'], ['nightly', 'Overnight work'], ['rules', 'Rules for every board'], ['reviewers', 'Reviewers'], ['closed', 'Closed boards']];
  // Linear and Slack open from their Integrations rows, so they have modals and no summary rows.
  const keys = [['linear', 'Linear'], ['slack', 'Slack']];
  const sectionOf = (hash) => {
    const id = { push: 'devices', notifications: 'devices', 'closed-boards': 'closed', polling: 'nightly', quiet: 'nightly' }[hash?.slice(1)] || hash?.slice(1);
    return [...sections, ...keys].some(([section]) => section === id) ? id : null;
  };
  const markup = () => `${sections.map(([id, title]) => `<button type="button" class="hub-setting" id="${id}" data-settings-open="${id}" aria-haspopup="dialog"><span class="text"><span class="title">${title}</span><span class="sub" data-summary="${id}">Loading…</span></span><span class="chev" aria-hidden="true">›</span></button>`).join('')}
<dialog class="settings-modal hub-modal" id="hubSettingsModal" aria-labelledby="hubSettingsTitle">${globalThis.BoardUI.sheetHead({ id: 'hubSettingsTitle', title: '', sub: 'Hub settings', close: 'data-settings-dismiss', label: 'Close hub settings', focus: true })}<div class="set settings-body"><div class="hs-flash"></div><div class="setting-content"></div></div><div class="settings-footer"><button type="button" data-settings-dismiss>Done</button></div>
<dialog class="sheet reminders-sheet" id="remindersSheet" aria-labelledby="remindersTitle"><div class="reminders-body"><div class="grab" aria-hidden="true"></div>${globalThis.BoardUI.sheetHead({ id: 'remindersTitle', title: 'Reminders', close: 'data-reminders-dismiss' })}<div class="reminders-content"></div></div></dialog>
<dialog class="sheet closed-sheet" id="closedSheet" aria-labelledby="closedTitle"><div class="closed-body"><div class="grab" aria-hidden="true"></div>${globalThis.BoardUI.sheetHead({ id: 'closedTitle', title: '', close: 'data-closed-dismiss' })}<div class="closed-content"></div></div></dialog>
<dialog class="sheet delete-sheet" id="deleteSheet" aria-labelledby="deleteTitle"><form id="deleteForm"><div class="grab" aria-hidden="true"></div><h2 id="deleteTitle"></h2><div class="delete-words"></div><label for="deleteTyped">Type <strong id="deleteTypeName"></strong> to confirm.<input id="deleteTyped" autocomplete="off" autocapitalize="off" spellcheck="false" required></label><div class="sheet-actions"><button type="button" data-delete-cancel>Cancel</button><button class="danger" type="submit" id="deleteConfirm" disabled>Delete</button></div></form></dialog></dialog>`;

  globalThis.HubSettings = {
    markup,
    create: (root, siteRoot, ctx) => BoardView.page(root, siteRoot, (B) => {
      const top = B.$('.hs-flash');
      const modal = B.$('#hubSettingsModal');
      const content = B.$('.setting-content');
      const remindersSheet = B.$('#remindersSheet');
      const closedSheet = B.$('#closedSheet');
      const deleteSheet = B.$('#deleteSheet');
      const deleteTyped = B.$('#deleteTyped');
      const deleteConfirm = B.$('#deleteConfirm');
      // The closed board the Delete sheet asks about, and what undoes that sheet's focus.
      let deleting = null;
      let unfocusDelete = null;
      // The closed board whose detail sheet is open.
      let shownClosed = null;
      // GET /_hub/devices's {devices, blocked}, null until it first answers; the device whose Remove asks to confirm.
      let devices = null;
      let devicesOffline = false;
      let confirming = null;
      let turningOn = false;
      let tested = '';
      let asked = 0;
      let active = null;
      let settingsURL = '/_hub/';
      let returnFocus = null;
      let flash = null;
      let rules = null;
      let rulesJSON = '';
      let tokenSlot = null;
      let emojiSlot = null;
      let reviewersSlot = null;
      // The times emptied and left, by their form's action, until one is typed or the modal closes.
      const cleared = new Set();
      const { HubReviewers, BoardDraftBox } = /** @type {any} */ (globalThis);
      const { changes } = globalThis.BoardUI;
      const pickers = HubKit.durationPickers(B);
      const answers = HubKit.answers(B, {
        url: '/_hub/api/settings',
        shown: () => last,
        paint(d) {
          if (!d) { top.innerHTML = '<p class="note">Offline. Is the host awake?</p>'; return; }
          last = d;
          if (!B.alive()) return;
          paint();
        },
      });
      B.takeSettings = answers.offer;

      function paint() {
        if (!last) return;
        paintAll();
        changes.draw();
      }
      function paintAll() {
        const { row, tile } = HubUI;
        top.innerHTML = HubUI.flash(flash);
        const scrollTop = B.$('.settings-body').scrollTop;
        if (active === 'pause') {
          content.innerHTML = `<div class="group">${pauseRow(last.pause)}</div><p class="note">Running steps finish. No new builders, planners or pulls start on any board until then, as when usage reaches the pause line.</p>`;
        } else if (active === 'nightly') {
          // A time being typed keeps its box: a redraw would drop what isn't saved yet.
          if (!document.activeElement?.matches?.('input[data-autosave]')) content.innerHTML = nightlyRows(last.nightly, cleared);
        } else if (active === 'linear') {
          if (tokenSlot) tokenSlot.set(last.linear);
          else {
            tokenSlot = LinearKey.mount(content, { kind: 'linear', state: last.linear,
              saved(out) { flash = null; answers.offer(out); ctx.sidebarChanged?.(); } });
          }
        } else if (active === 'slack') {
          // docs/adr/2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md: how Claude's Slack
          // connector answers the hub (hub/views.mjs slackWords), then, while Slack is on, the reactions and signature
          // (slack-emoji.js).
          const s = last.slack;
          if (!B.$('.slack-status')) content.innerHTML = '<div class="slack-status"></div><div class="slack-emoji"></div>';
          if (!s.on) { emojiSlot?.destroy(); emojiSlot = null; B.$('.slack-emoji').innerHTML = ''; }
          else if (emojiSlot) emojiSlot.set(last.slackEmoji);
          else emojiSlot = SlackEmoji.mount(B.$('.slack-emoji'), { view: last.slackEmoji, saved: (view) => { last.slackEmoji = view; answers.keep(); }, reload: () => answers.load() });
          const failing = s.state === 'not ready';
          const retry = s.retry ? '<form method="post" action="/_hub/settings/slack-retry"><button class="btn quiet">Retry</button></form>' : '';
          const toggle = `<form method="post" action="/_hub/settings/slack"><button class="btn${s.on ? ' quiet danger' : ''}" name="value" value="${s.on ? 'off' : 'on'}">${s.on ? 'Turn off' : 'Turn on Slack'}</button></form>`;
          B.$('.slack-status').innerHTML = `<div class="group">${row({ icon: tile('slack', failing ? 'var(--color-notice)' : 'var(--color-quiet)'), title: esc(s.title),
            sub: [s.state && `<span class="st ${failing ? 'wait' : 'off'}">${esc(s.state)}</span>`, esc(s.sub)].filter(Boolean).join(' · '),
            trail: `<span class="slack-acts">${retry}${toggle}</span>` })}</div><p class="note">${esc(s.note)}</p>`;
        } else if (active === 'reviewers') {
          if (reviewersSlot) reviewersSlot.set(last.reviewers);
          else {
            content.innerHTML = '<div class="hub-reviewers"></div>';
            reviewersSlot = HubReviewers.mount(B.$('.hub-reviewers'), { reviewers: last.reviewers,
              saved(list) { last.reviewers = list; answers.keep(); B.$('[data-summary="reviewers"]').textContent = HubReviewers.summary(list); } });
          }
        } else if (active === 'devices') {
          content.innerHTML = `<div class="group">${hubRows(last)}</div>${devices ? deviceRows(devices, confirming, { hubOn: last.on.on, here: device.state(), turningOn, tested })
            : `<p class="note">${devicesOffline ? globalThis.BoardUI.onceOnline('The devices') : 'Loading…'}</p>`}`;
        } else if (active === 'closed') {
          content.innerHTML = `<div class="group">${(last.closed || []).length ? last.closed.map(closedRow).join('') : '<p class="note">No closed boards.</p>'}</div>`;
        }
        const shown = closedSheet.open && (last.closed || []).find((b) => b.route === shownClosed);
        if (closedSheet.open && !shown) { deleteSheet.close(); closedSheet.close(); }
        if (shown) {
          B.$('#closedTitle').textContent = shown.title;
          B.$('.closed-content').innerHTML = closedDetail(shown);
        }
        B.$('.reminders-content').innerHTML = remindersRows(last.reminders);
        pickers.painted();
        B.$('.settings-body').scrollTop = scrollTop;
        const summaries = {
          pause: last.pause.summary,
          devices: devices ? devicesSummary() : devicesOffline ? 'Offline' : 'Loading…',
          nightly: last.nightly.summary,
          rules: last.rules.length ? `${last.rules.length} rule${last.rules.length === 1 ? '' : 's'}` : 'None yet',
          reviewers: HubReviewers.summary(last.reviewers),
          closed: last.closed?.length ? `${last.closed.length} closed` : 'No closed boards',
        };
        for (const [id] of sections) B.$(`[data-summary="${id}"]`).textContent = summaries[id];
        if (active !== 'rules') return;
        const rulesBox = B.$('#hubRules');
        const json = JSON.stringify(last.rules);
        if (!rules) {
          const { formDrafts } = BoardUI;
          formDrafts.load(formDrafts.HUB);
          rules = RulesEditor.mount(rulesBox, {
            rules: last.rules, buttons: { primary: 'btn', quiet: 'btn quiet', icon: 'btn quiet' }, drafts: formDrafts.HUB,
            empty: 'No rules for every board yet.', placeholder: 'Add a rule, such as: Screenshots in every PR that changes a page',
            async save(body, at, draft) {
              const { ok, out, already, why, replaced } = await changes.send({ url: '/_hub/settings/rules', at, quiet: true, body, draft });
              if (replaced) return null;
              if (!ok) {
                if (active !== 'rules' || !B.alive()) changes.refusedToast(why);
                throw new Error(why);
              }
              if (already) { await answers.load(); return { rules: last.rules, message: 'Saved.' }; }
              const n = out.events.length;
              last.rules = out.rules;
              answers.keep();
              B.$('[data-summary="rules"]').textContent = out.rules.length ? `${out.rules.length} rule${out.rules.length === 1 ? '' : 's'}` : 'None yet';
              rulesJSON = JSON.stringify(out.rules);
              return { rules: out.rules, message: !out.changed ? 'Nothing changed.' : `Saved. Sent to ${n} board${n === 1 ? '' : 's'}${out.failed.length ? `; ${out.failed.length} could not take it.` : '.'}` };
            },
          });
          rulesJSON = json;
        } else if (json !== rulesJSON) {
          rules.set(last.rules);
          rulesJSON = json;
        }
      }

      function devicesSummary() {
        const here = device.state();
        const on = devices.devices.filter((d) => notified(d, here)).length;
        return [`${devices.devices.filter((d) => d.signedIn).length} signed in`,
          !last.on.on ? 'pushes off' : on ? `notifications on ${on}` : 'no notifications',
          here?.kind === 'blocked' && 'blocked on this device',
          devices.blocked.length && `${devices.blocked.length} blocked`].filter(Boolean).join(' · ');
      }

      function closeModal(restore = true) {
        if (remindersSheet.open) remindersSheet.close();
        if (deleteSheet.open) deleteSheet.close();
        if (closedSheet.open) closedSheet.close();
        modal.close();
        tokenSlot?.destroy(); tokenSlot = null;
        emojiSlot?.destroy(); emojiSlot = null;
        reviewersSlot?.destroy(); reviewersSlot = null;
        content.innerHTML = '';
        rules?.close(); rules = null;
        confirming = null;
        tested = '';
        active = null;
        cleared.clear();
        if (restore && returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
      }
      // Also used by shell.js for legacy links and pushes.
      B.openSettings = async (view, opener) => {
        const id = sectionOf(view?.hash);
        if (id !== active) {
          closeModal(!id);
          active = id;
          if (id) {
            returnFocus = opener || B.$(`#${id}`);
            B.$('#hubSettingsTitle').textContent = [...sections, ...keys].find(([section]) => section === id)[1];
            B.$('#hubSettingsModal .sheet-head .muted').textContent = keys.some(([key]) => key === id) ? 'Integrations' : 'Hub settings';
            content.innerHTML = id === 'rules' ? '<div id="hubRules" class="rules-box"></div>' : '<p class="note">Loading…</p>';
            if (id === 'devices') loadDevices();
            flash = null;
            paint();
            ctx.closeSidebar?.();
            BoardUI.openSheet(modal);
            B.$('.settings-body').scrollTop = 0;
            B.$('#hubSettingsTitle').focus({ preventScroll: true });
          }
        }
        settingsURL = AppRouter.urlOf({ kind: 'hub', ...(id ? { hash: `#${id}` } : {}) });
        history.replaceState(history.state, '', settingsURL);
        return true;
      };
      const dismiss = () => B.openSettings({ kind: 'hub' });
      B.on(modal, 'cancel', (e) => { e.preventDefault(); dismiss(); });
      B.on(root, 'click', (e) => {
        const opener = e.target.closest?.('[data-settings-open]');
        if (opener) { B.openSettings({ hash: `#${opener.dataset.settingsOpen}` }, opener); return; }
        if (e.target.closest?.('[data-reminders-open]')) { BoardUI.openSheet(remindersSheet); return; }
        if (e.target.closest?.('[data-reminders-dismiss]')) { remindersSheet.close(); return; }
        if (e.target.closest?.('[data-settings-dismiss]')) { dismiss(); return; }
        if (BoardUI.onBackdrop(e, modal)) {
          const r = modal.getBoundingClientRect();
          if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dismiss();
        }
      });
      B.on(window, 'hashchange', async () => {
        if (!(await B.openSettings(AppRouter.viewOf(location.href))) && B.alive()) history.replaceState(history.state, '', settingsURL);
      });
      B.atUnmount(() => closeModal(false));
      B.atUnmount(BoardUI.swipeToDismiss(modal));
      B.atUnmount(BoardUI.swipeToDismiss(remindersSheet));
      B.atUnmount(BoardUI.swipeToDismiss(closedSheet));
      B.atUnmount(BoardUI.swipeToDismiss(deleteSheet));
      B.on(remindersSheet, 'click', (e) => { if (BoardUI.onBackdrop(e, remindersSheet)) remindersSheet.close(); });
      B.on(closedSheet, 'click', (e) => { if (BoardUI.onBackdrop(e, closedSheet)) closedSheet.close(); });
      B.on(deleteSheet, 'click', (e) => { if (BoardUI.onBackdrop(e, deleteSheet)) deleteSheet.close(); });
      const releaseDelete = () => { unfocusDelete?.(); unfocusDelete = null; };
      B.on(deleteSheet, 'close', releaseDelete);
      B.atUnmount(releaseDelete);
      function askDelete(board) {
        deleting = board;
        B.$('#deleteTitle').textContent = `Delete ${board.title} for good?`;
        B.$('.delete-words').innerHTML = deleteWords(board);
        B.$('#deleteTypeName').textContent = board.title;
        deleteTyped.value = '';
        deleteConfirm.disabled = true;
        releaseDelete();
        BoardUI.openSheet(deleteSheet);
        unfocusDelete = BoardDialogs.focusField(deleteTyped);
      }
      B.on(deleteTyped, 'input', () => { deleteConfirm.disabled = deleteTyped.value !== deleting.title; });
      B.on(B.$('#deleteForm'), 'submit', (e) => {
        e.preventDefault();
        if (deleteTyped.value !== deleting?.title) return;
        deleteSheet.close();
        closedSheet.close();
        act(deleting.route, 'delete');
      });
      const device = HubKit.device(B, { paint });
      // The hub has heard this browser's subscription by then, which may have linked it to this device.
      device.ready.then(() => { if (B.alive()) loadDevices(); });
      // Reopens or deletes the closed board at route, its row reading reopening… or deleting… until the hub answers.
      async function act(route, kind) {
        flash = null;
        const { title } = last.closed.find((b) => b.route === route);
        const sent = changes.send({ url: `/_hub/${kind}-board`, name: closing(route), at: `[data-closed-open="${route}"]`, value: kind, body: { route } });
        paint();
        const { ok, out } = await sent;
        if (ok) {
          last.closed = (last.closed || []).filter((b) => b.route !== route);
          answers.keep();
          ctx.sidebarChanged?.();
          if (kind === 'reopen') flash = { text: `Board reopened. The hub starts its orchestrator when something waits on it.${out.saved ? ` Work the close kept is saved on the branch ${out.saved}.` : ''}` };
        }
        if (B.alive()) paint();
        // The page's own sheet, so a delete's answer is told wherever the owner is by now.
        if (ok && kind === 'delete') globalThis.BoardUI.showLeft({ title, closed: false, kept: out.kept });
      }
      // The devices and the blocked ones, read with each settings refresh and after each change to one. Only the newest
      // read's answer is drawn.
      async function loadDevices() {
        const ask = ++asked;
        // Out of reach, they are the last answer this device had (shell.js HUB_PAGES).
        const out = await globalThis.BoardUI.pageCopy.answer('/_hub/devices', document.documentElement.dataset.shape).catch(() => null);
        if (ask !== asked) return;
        if (out) devices = { devices: out.devices, blocked: out.blocked };
        devicesOffline = !out;
        if (B.alive()) paint();
      }
      // Removes a device (DELETE /_hub/devices/<id>), turns its notifications on or off (POST
      // /_hub/devices/<id>/notifications) or lets a blocked one try a PIN again (DELETE /_hub/blocked/<key>).
      // One already gone is refused and drops off as the list reloads; one still listed says why it was.
      async function changeDevice(change, listed, words) {
        confirming = null;
        flash = null;
        const sent = changes.send({ method: 'DELETE', ...change, quiet: true });
        paint();
        const { ok, why, replaced } = await sent;
        if (replaced) return;
        await loadDevices();
        if (ok) ctx.sidebarChanged?.();
        if (ok || !listed() || !B.alive()) return;
        flash = { text: `${words}: ${why}`, error: true };
        paint();
      }
      function unblockDevice(key) {
        const blocked = () => devices?.blocked.find((x) => x.key === key);
        const b = blocked();
        changeDevice({ url: `/_hub/blocked/${encodeURIComponent(key)}`, name: unblocking(key), at: `[data-device-unblock="${CSS.escape(key)}"]` }, blocked, `Could not unblock ${b.name || b.ip}`);
      }
      const listedDevice = (id) => devices?.devices.find((d) => d.id === id);
      function removeDevice(id) {
        changeDevice({ url: `/_hub/devices/${encodeURIComponent(id)}`, name: removal(id), at: `[data-device-remove="${CSS.escape(id)}"]` }, () => listedDevice(id), `Could not remove ${listedDevice(id).name}`);
      }
      // Turning this device on asks the browser too, so it goes through hub-kit.js device; the rest is the hub's alone.
      async function turnDevice(id, on) {
        const { me, name } = listedDevice(id);
        if (!me || !on) {
          changeDevice({ url: `/_hub/devices/${encodeURIComponent(id)}/notifications`, method: 'POST', name: `notifications ${id}`, at: `[data-device-push="${CSS.escape(id)}"]`, value: on, body: { on } },
            () => listedDevice(id), `Could not turn ${on ? 'on' : 'off'} notifications on ${name}`);
          return;
        }
        flash = null;
        turningOn = true;
        const ended = device.turnOn({ at: `[data-device-push="${CSS.escape(id)}"]` });
        paint();
        await ended;
        await loadDevices();
        turningOn = false;
        if (!B.alive()) return;
        paint();
        ctx.sidebarChanged?.();
      }
      async function testDevice() {
        tested = null;
        paint();
        tested = await device.test() ? 'Sent' : 'Could not send';
        if (B.alive()) paint();
      }
      B.on(root, 'change', (e) => { const id = e.target.dataset?.devicePush; if (id) turnDevice(id, e.target.checked); });
      B.on(root, 'click', (e) => {
        if (e.target.closest?.('[data-device-test]')) { testDevice(); return; }
        const remove = e.target.closest?.('[data-device-remove]');
        if (remove) { confirming = remove.dataset.deviceRemove; paint(); return; }
        if (e.target.closest?.('[data-device-cancel]')) { confirming = null; paint(); return; }
        const confirm = e.target.closest?.('[data-device-confirm]');
        if (confirm) removeDevice(confirm.dataset.deviceConfirm);
        const unblock = e.target.closest?.('[data-device-unblock]');
        if (unblock) unblockDevice(unblock.dataset.deviceUnblock);
      });
      B.on(root, 'click', async (e) => {
        if (e.target.closest?.('[data-closed-dismiss]')) { closedSheet.close(); return; }
        if (e.target.closest?.('[data-delete-cancel]')) { deleteSheet.close(); return; }
        const opener = e.target.closest?.('[data-closed-open]');
        if (opener) {
          shownClosed = opener.dataset.closedOpen;
          BoardUI.openSheet(closedSheet);
          paint();
          return;
        }
        const button = e.target.closest?.('[data-closed-reopen], [data-closed-delete]');
        if (!button) return;
        const kind = button.dataset.closedDelete ? 'delete' : 'reopen';
        const board = (last.closed || []).find((b) => b.route === (button.dataset.closedDelete || button.dataset.closedReopen));
        if (!board) return;
        if (kind === 'delete') { askDelete(board); return; }
        if (!(await BoardDialogs.confirm(reopenConfirm(board))) || !B.alive()) return;
        closedSheet.close();
        act(board.route, kind);
      });
      B.on(root, 'change', async (e) => {
        const on = e.target;
        if (on.id !== 'notifyOn') return;
        if (on.checked || await BoardDialogs.confirm(on.dataset.confirm)) on.form.requestSubmit();
        else on.checked = true;
      });
      HubKit.forms(B, { answers, answered() { flash = null; ctx.sidebarChanged?.(); } });
      // A time left, or changed from elsewhere in the page. hub-kit.js saves it, and nothing for an emptied one.
      function timeLeft({ target }) {
        if (!target.matches?.('input[data-autosave]') || !BoardDraftBox.left(target)) return;
        const action = target.closest('form').getAttribute('action');
        if (target.value) cleared.delete(action); else cleared.add(action);
        BoardDraftBox.afterPress(() => { if (B.alive()) paint(); });
      }
      B.on(root, 'focusout', timeLeft);
      B.on(root, 'change', timeLeft);
      // An open modal holds the refreshes, but Slack's while it reads checking, which waits only to be told the answer.
      const held = () => (active === 'slack' && last?.slack.state === 'checking' ? 'input:focus, textarea:focus' : 'dialog[open], input:focus, textarea:focus');
      B.refreshSettings = HubKit.live(B, {
        answers,
        signal: ctx.signal,
        streaming: ctx.streaming,
        linked(online) { if (online) loadDevices(); },
        busy: () => device.busy() || Boolean(root.querySelector(held())),
      });
      paint();
      B.openSettings(ctx.view);
    }),
  };
})();
