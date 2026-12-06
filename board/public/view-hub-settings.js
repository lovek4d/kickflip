// HubSettings: summary rows open centred settings modals ([hub settings open as modals](docs/adr/2026-11-01-1221-hub-settings-open-as-modals.md)), using
// settingsView's words from GET /_hub/api/settings. Linear's key and Slack open the same modal from the button on their Integrations rows (view-hub.js),
// with no summary row of their own ([Linear and Slack keys open in modals from their Integrations rows](docs/adr/2026-11-09-2230-linear-and-slack-keys-open-in-modals-from-their-integrations-rows.md)); Slack's
// says how Claude's Slack connector answers the hub, then holds its PR state reactions and signature (slack-emoji.js). Pause hub, first, posts to /_hub/settings/hub-pause. Each toggle and snooze posts to /_hub/settings/notifications, except
// Idle notification's, which posts to /_hub/settings/idle-notification, Push after N minutes' stepper, which posts to
// /_hub/settings/push-minutes, and the Alerts sheet's, which Notifications' Alerts row opens stacked on the modal: its toggles post to /_hub/settings/alerts. The Reminders row
// opens a sheet stacked the same way, each reminder's Cancel posting to /_hub/settings/reminders. Quiet
// hours' times and hold to /_hub/settings/quiet, its Overnight work toggles to /_hub/settings/overnight, and saves at once, as Linear's key does through linear-key.js; Done waits for
// a key's save to land. The rules editor saves through POST /_hub/settings/rules
// and marks [data-dirty] while an edit is unsaved, so the shell asks before leaving then. The data refreshes every 30 seconds while nothing is being edited.
// A Closed boards row opens that board's detail sheet, stacked on the modal. Its Reopen confirms; its Delete opens a
// sheet over it asking for the board's title typed exactly. Each then posts to /_hub/reopen-board or /_hub/delete-board
// while the row reads reopening… or deleting…; a refusal shows under the row with Retry
// (docs/adr/2026-11-18-2300-a-closed-board-can-be-deleted.md,
// docs/adr/2026-12-02-1400-closing-a-board-is-a-press-and-hold-and-deleting-one-asks-its-name.md).
// Devices lists the devices signed in with a PIN and the blocked ones from GET /_hub/devices, read again with each
// refresh; Remove, after a confirm under its row, sends DELETE /_hub/devices/<id>, and Unblock DELETE
// /_hub/blocked/<key>. Its last row's Show PIN opens Sign in a device (view-hub.js)
// (docs/adr/2026-11-19-0130-a-device-signs-in-with-a-60-second-pin-and-three-misses-block-it.md).
(function () {
  // The last data, which a return to the view paints at once.
  let last = null;
  const { esc } = HubUI;
  const ACTION = '/_hub/settings/notifications';

  const { durationPicker } = HubKit;
  // Pause hub (docs/adr/2026-11-05-1849-pause-board-and-pause-hub-pause-new-work-by-hand.md), gray as every paused status.
  const pauseRow = (p) => durationPicker({ id: 'pauseHub', title: 'Pause hub', icon: HubUI.tile('pause', 'var(--color-quiet)'),
    action: '/_hub/settings/hub-pause', name: 'pause', choices: p.choices, on: p.on, button: 'Resume' });
  const snoozeRow = (d) => durationPicker({ id: 'snooze', title: 'Snooze', icon: HubUI.tile('snooze', '#a855f7'), action: ACTION, name: 'snooze',
    choices: d.snooze?.choices, on: d.snoozed, button: 'End' });
  // The on/off, snooze and weekend rows (docs/adr/2026-10-29-1639-notifications-can-be-off-snoozed-or-off-on-weekends.md).
  function notificationRows(d) {
    const { tile } = HubUI;
    const toggle = ({ icon, set, title, checked, attrs = '' }) => `<form class="row field" method="post" action="${ACTION}"><input type="hidden" name="set" value="${set}">${icon}<label class="body"><span class="text"><span class="title">${title}</span></span><input type="checkbox" name="value" value="on" class="toggle"${attrs}${checked ? ' checked' : ''}></label></form>`;
    const onRow = toggle({ icon: tile('power', d.on.on ? '#22c55e' : '#6b7280'), set: 'on', title: 'Push notifications', checked: d.on.on,
      attrs: ` id="notifyOn" data-confirm="${esc(d.on.confirm)}"` });
    const weekendRow = toggle({ icon: tile('calendar', 'var(--color-quiet)'), set: 'weekends', title: 'Off on weekends', checked: d.weekends.on, attrs: ' data-submit' });
    const alertsRow = `<button type="button" class="row" data-alerts-open aria-haspopup="dialog">${tile('bell', 'var(--accent)')}<span class="body"><span class="text"><span class="title">Alerts</span><span class="sub">${esc(d.alerts.summary)}</span></span><span class="chev" aria-hidden="true">›</span></span></button>`;
    // docs/adr/2026-12-05-1700-the-idle-push-is-one-hub-setting-on-by-default.md
    const idleRow = `<form class="row field" method="post" action="/_hub/settings/idle-notification">${tile('moon', d.idle.on ? 'var(--accent)' : 'var(--color-quiet)')}<label class="body"><span class="text"><span class="title">Idle notification</span><span class="sub wrap">${esc(d.idle.sub)}</span></span><input type="checkbox" name="value" value="on" class="toggle" data-submit${d.idle.on ? ' checked' : ''}></label></form>`;
    // docs/adr/2026-12-05-1603-the-minutes-before-the-idle-and-stalled-pushes-are-one-hub-setting.md
    const pushAfter = HubUI.countControl(`Push after ${d.pushAfter.minutes} minutes`, d.pushAfter.minutes, '/_hub/settings/push-minutes', esc(d.pushAfter.sub), { step: 5, min: 5, max: 240 });
    const reminders = d.reminders.summary ? `<span class="sub">${esc(d.reminders.summary)}</span>` : '';
    const remindersRow = `<button type="button" class="row" data-reminders-open aria-haspopup="dialog">${tile('clock', 'var(--color-info)')}<span class="body"><span class="text"><span class="title">Reminders</span>${reminders}</span><span class="chev" aria-hidden="true">›</span></span></button>`;
    return `${onRow}\n${snoozeRow(d)}\n${weekendRow}\n${idleRow}\n${pushAfter}\n${alertsRow}\n${remindersRow}`;
  }

  // docs/adr/2026-11-17-1505-alerts-opt-in-to-sounding-the-live-row-as-implement-or-a-merge-joins.md
  // The Alerts sheet: what an alert does, then a toggle per kind posting kind=<kind> to /_hub/settings/alerts.
  function alertsRows(a) {
    const { tile } = HubUI;
    const kind = (k) => `<form class="row field" method="post" action="/_hub/settings/alerts"><input type="hidden" name="kind" value="${esc(k.kind)}">${tile(k.kind === 'merge' ? 'merge' : 'power', 'var(--accent)')}<label class="body"><span class="text"><span class="title">${esc(k.title)}</span><span class="sub wrap">${esc(k.sub)}</span></span><input type="checkbox" name="value" value="on" class="toggle" data-submit${k.on ? ' checked' : ''}></label></form>`;
    return `<p class="note">${esc(a.note)}</p><div class="group">${a.kinds.map(kind).join('')}</div>`;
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

  // Quiet hours (docs/adr/2026-11-04-0226-the-hub-checks-every-minute-while-youre-here-and-every-5-when-away.md): start and
  // end, each saved once its picker closes, the overnight hold, the muted cadence hint and what the snoozes and wake read.
  function quietRows(q) {
    const { row, tile } = HubUI;
    const time = (name, title, value) => `<form class="row field" method="post" action="/_hub/settings/quiet"><label class="body"><span class="text title">${title}</span><input type="time" name="${name}" value="${esc(value)}" required data-autosave></label></form>`;
    const holdRow = `<form class="row field" method="post" action="/_hub/settings/quiet"><input type="hidden" name="set" value="hold">${tile('moon', 'var(--accent)')}<label class="body"><span class="text"><span class="title">Hold pushes</span><span class="sub wrap">${esc(q.hold.sub)}</span></span><input type="checkbox" name="value" value="on" class="toggle" data-submit${q.hold.on ? ' checked' : ''}></label></form>`;
    const reads = q.reads.map((r) => row({ title: esc(r.title), sub: `<span class="sub wrap">${esc(r.sub)}</span>` })).join('');
    return `<div class="group">${time('start', 'Starts', q.start)}${time('end', 'Ends', q.end)}${holdRow}</div><p class="quiet-hint">${esc(q.hint)}</p>`
      + `<h2 class="label">Overnight work</h2><div class="group">${overnightRows(q.overnight)}</div>`
      + `<h2 class="label">Snoozes and weekends read</h2><div class="group">${reads}</div>`;
  }

  // Overnight work (docs/adr/2026-11-15-0700-quiet-hours-list-the-overnight-work-each-job-on-by-default.md): when it
  // starts, then a row per job with its last run and a toggle posting to /_hub/settings/overnight. An off row greys.
  const RUN_COLOURS = { ok: 'var(--color-success)', failed: 'var(--color-danger)', never: 'var(--color-quiet)', off: 'var(--color-quiet)' };
  function overnightRows(o) {
    const { tile } = HubUI;
    const run = (last) => `<span class="sub wrap run ${last.tone}">${last.href ? `<a href="${esc(last.href)}">${esc(last.text)}</a>` : esc(last.text)}</span>`;
    const job = (j) => `<form class="row field${j.on ? '' : ' off'}" method="post" action="/_hub/settings/overnight"><input type="hidden" name="job" value="${esc(j.id)}">${tile(j.icon, RUN_COLOURS[j.last.tone])}<label class="body"><span class="text"><span class="title">${esc(j.title)}</span><span class="sub wrap">${esc(j.sub)}</span>${run(j.last)}</span><input type="checkbox" name="value" value="on" class="toggle" aria-label="${esc(j.title)}" data-submit${j.on ? ' checked' : ''}></label></form>`;
    return `<div class="row"><span class="body"><span class="text"><span class="sub wrap">${esc(o.starts)}</span></span></span></div>${o.jobs.map(job).join('')}`;
  }

  // A closed board's row: a button opening its detail sheet, reading reopening… or deleting… while that runs, and under it
  // a refused act's reason with Retry.
  function closedRow(b, { pending, failed }) {
    const busy = pending?.route === b.route ? `${pending.act === 'delete' ? 'deleting' : 'reopening'}…` : '';
    const fault = !busy && failed[b.route];
    const open = `<button type="button" class="row" data-closed-open="${esc(b.route)}" aria-haspopup="dialog"${pending ? ' disabled' : ''}><span class="body"><span class="text"><span class="title">${esc(b.title)}</span><span class="sub">${busy || `/${esc(b.route)}`}</span></span><span class="chev" aria-hidden="true">›</span></span></button>`;
    return open + (fault ? HubUI.row({ title: '', sub: `<span class="danger">${esc(fault.error)}</span>`, wrap: true,
      trail: `<button class="btn" type="button" data-closed-retry="${esc(b.route)}"${pending ? ' disabled' : ''}>Retry</button>` }) : '');
  }
  // A closed board's detail sheet: where it lived and when it closed, then Reopen and a red Delete.
  const closedDetail = (b) => `<div class="group">${HubUI.row({ title: 'Route', trail: `<span class="muted">/${esc(b.route)}</span>` })}${b.closedAt ? HubUI.row({ title: 'Closed', trail: `<span class="muted">${esc(BoardUI.cardTime(b.closedAt))}</span>` }) : ''}${b.repo ? HubUI.row({ title: 'Repo', sub: esc(b.repo), wrap: true }) : ''}</div>`
    + `<div class="closed-actions"><button class="btn" type="button" data-closed-reopen="${esc(b.route)}">Reopen</button><button class="btn danger" type="button" data-closed-delete="${esc(b.route)}">Delete</button></div>`;
  const reopenConfirm = (b) => `Reopen ${b.title}? /${b.route} and its port are taken back and its session starts.`;
  // What the Delete sheet says goes and stays.
  const deleteWords = (b) => `<p><b>Goes:</b> its closed entry, freeing /${esc(b.route)} and its port; its site folder with its tasks, threads, notes and visuals; its builders’ worktrees and local branches; and its clone in the hub’s repos folder unless another board uses it.</p><p><b>Kept:</b> your own repo folder, anything another board still uses, and GitHub’s issues, PRs and branches.</p><p class="muted small">This can’t be undone and touches no GitHub data.</p>`;

  // docs/adr/2026-11-19-0130-a-device-signs-in-with-a-60-second-pin-and-three-misses-block-it.md
  // docs/adr/2026-11-19-0630-the-pin-page-signs-in-at-the-eighth-digit-and-devices-holds-sign-in-a-device.md
  // Devices (GET /_hub/devices): a row per device signed in with a PIN, when it signed in and was last seen, this device
  // tagged and its Remove off. Remove asks under its row first; confirmed, it reads removing… until the hub answers.
  // Then Blocked devices, a row per client its third wrong PIN blocked, at its last try, whose Unblock reads
  // Unblocking… until the hub answers; then the Sign in a device row, whose Show PIN opens view-hub.js's PIN dialog
  // over this modal.
  function deviceRows({ devices, blocked }, { confirming, removing, unblocking }) {
    const { ago } = BoardUI;
    const row = (d) => {
      const busy = removing === d.id;
      const remove = `<button type="button" class="btn quiet${d.me ? '' : ' danger'}" data-device-remove="${esc(d.id)}"${d.me || removing ? ' disabled' : ''}>${busy ? 'Removing…' : 'Remove'}</button>`;
      const ask = confirming === d.id && !busy ? `<div class="row device-confirm"><span>Remove <b>${esc(d.name)}</b>? It signs out on its next request.</span><button type="button" class="btn quiet" data-device-cancel>Cancel</button><button type="button" class="btn danger" data-device-confirm="${esc(d.id)}">Remove</button></div>` : '';
      return `<div class="row"><span class="body"><span class="text"><span class="title">${esc(d.name)}${d.me ? '<span class="device-tag">This device</span>' : ''}</span><span class="sub">signed in ${esc(ago(d.at))} · seen ${esc(ago(d.seen))}</span></span></span>${remove}</div>${ask}`;
    };
    const blockedRow = (b) => {
      const sub = [b.name && b.ip, `last tried ${ago(b.at)}`].filter(Boolean).join(' · ');
      const unblock = `<button type="button" class="btn quiet" data-device-unblock="${esc(b.key)}"${unblocking ? ' disabled' : ''}>${unblocking === b.key ? 'Unblocking…' : 'Unblock'}</button>`;
      return `<div class="row"><span class="body"><span class="text"><span class="title">${esc(b.name || b.ip)}</span><span class="sub">${esc(sub)}</span></span></span>${unblock}</div>`;
    };
    return `<p class="note">Signed in with a PIN. Removing one signs it out; it needs a new PIN to come back.</p><div class="group device-list">${devices.map(row).join('')}</div>`
      + '<p class="note">Name is the tailnet node; a device with none shows its browser and OS.</p>'
      + '<h2 class="label">Blocked devices</h2>'
      + (blocked.length ? `<p class="note">Three wrong PINs block a device. Unblock lets it try a PIN again.</p><div class="group blocked-list">${blocked.map(blockedRow).join('')}</div>`
        : '<p class="note blocked-none">No blocked devices. A device that gets its PIN wrong three times lands here.</p>')
      + '<h2 class="label">Sign in a device</h2><div class="group pin-row"><div class="row"><span class="body"><span class="text"><span class="title">Sign in a device</span><span class="sub">Show a PIN to type on the new device</span></span></span><button type="button" class="btn" data-pin-open aria-haspopup="dialog">Show PIN</button></div></div>';
  }

  const sections = [['pause', 'Pause hub'], ['devices', 'Devices'], ['notifications', 'Notifications'], ['appearance', 'Appearance'], ['quiet', 'Quiet hours'], ['rules', 'Rules for every board'], ['closed', 'Closed boards']];
  // Linear and Slack open from their Integrations rows, so they have modals and no summary rows.
  const keys = [['linear', 'Linear'], ['slack', 'Slack']];
  const sectionOf = (hash) => {
    const id = { push: 'notifications', 'closed-boards': 'closed', polling: 'quiet' }[hash?.slice(1)] || hash?.slice(1);
    return [...sections, ...keys].some(([section]) => section === id) ? id : null;
  };
  // Polls opens the hub's Polls page, /_hub/polls (hub/polls-page.mjs), a page of its own rather than a modal.
  const pollsRow = '<a class="hub-setting" id="polls" href="/_hub/polls"><span class="text"><span class="title">Polls</span><span class="sub">Every job the hub, boards and pages run again and again, fastest first</span></span><span class="chev" aria-hidden="true">›</span></a>';
  const markup = () => `${sections.map(([id, title]) => `<button type="button" class="hub-setting" id="${id}" data-settings-open="${id}" aria-haspopup="dialog"><span class="text"><span class="title">${title}</span><span class="sub" data-summary="${id}">Loading…</span></span><span class="chev" aria-hidden="true">›</span></button>`).join('')}${pollsRow}
<dialog class="settings-modal hub-modal" id="hubSettingsModal" aria-labelledby="hubSettingsTitle"><div class="settings-head"><div><h2 id="hubSettingsTitle" tabindex="-1"></h2><p class="muted small">Hub settings</p></div><button type="button" class="ghost" data-settings-dismiss aria-label="Close hub settings">✕</button></div><div class="set settings-body"><div class="hs-flash"></div><div class="setting-content"></div></div><div class="settings-footer"><button type="button" data-settings-dismiss>Done</button></div>
<dialog class="sheet alerts-sheet" id="alertsSheet" aria-labelledby="alertsTitle"><div class="alerts-body"><div class="grab" aria-hidden="true"></div><div class="sheet-head"><h2 id="alertsTitle">Alerts</h2><button type="button" class="ghost" data-alerts-dismiss aria-label="Close Alerts">✕</button></div><div class="alerts-content"></div></div></dialog>
<dialog class="sheet alerts-sheet" id="remindersSheet" aria-labelledby="remindersTitle"><div class="alerts-body"><div class="grab" aria-hidden="true"></div><div class="sheet-head"><h2 id="remindersTitle">Reminders</h2><button type="button" class="ghost" data-reminders-dismiss aria-label="Close Reminders">✕</button></div><div class="reminders-content"></div></div></dialog>
<dialog class="sheet closed-sheet" id="closedSheet" aria-labelledby="closedTitle"><div class="closed-body"><div class="grab" aria-hidden="true"></div><div class="sheet-head"><h2 id="closedTitle"></h2><button type="button" class="ghost" data-closed-dismiss aria-label="Close">✕</button></div><div class="closed-content"></div></div></dialog>
<dialog class="sheet delete-sheet" id="deleteSheet" aria-labelledby="deleteTitle"><form id="deleteForm"><div class="grab" aria-hidden="true"></div><h2 id="deleteTitle"></h2><div class="delete-words"></div><label for="deleteTyped">Type <strong id="deleteTypeName"></strong> to confirm.<input id="deleteTyped" autocomplete="off" autocapitalize="off" spellcheck="false" required></label><div class="sheet-actions"><button type="button" data-delete-cancel>Cancel</button><button class="danger" type="submit" id="deleteConfirm" disabled>Delete</button></div></form></dialog></dialog>`;

  globalThis.HubSettings = {
    markup,
    create: (root, siteRoot, ctx) => BoardView.page(root, siteRoot, (B) => {
      const top = B.$('.hs-flash');
      const modal = B.$('#hubSettingsModal');
      const content = B.$('.setting-content');
      const alertsSheet = B.$('#alertsSheet');
      const remindersSheet = B.$('#remindersSheet');
      const closedSheet = B.$('#closedSheet');
      const deleteSheet = B.$('#deleteSheet');
      const deleteTyped = B.$('#deleteTyped');
      const deleteConfirm = B.$('#deleteConfirm');
      // The closed board the Delete sheet asks about, and what undoes that sheet's keyboard fit and focus.
      let deleting = null;
      let unfitDelete = null;
      // The closed board whose detail sheet is open; the act running, {route, act: 'reopen'|'delete'}; and each route's
      // refused act, {act, error}, shown under its row with Retry.
      let shownClosed = null;
      let pending = null;
      const failed = {};
      // GET /_hub/devices's {devices, blocked}, null until it first answers; the device whose Remove asks to confirm; the
      // one being removed; the blocked client being unblocked.
      let devices = null;
      let devicesOffline = false;
      let confirming = null;
      let removing = null;
      let unblocking = null;
      let active = null;
      let settingsURL = '/_hub/';
      let returnFocus = null;
      let unfitModal = null;
      let flash = null;
      let rules = null;
      let rulesJSON = '';
      let tokenSlot = null;
      let emojiSlot = null;
      const pickers = HubKit.durationPickers(B);

      // The per-device OLED key app.html's head script reads before paint; colors.css reads the data-oled it sets.
      const oled = () => { try { return localStorage.getItem('hub:oled') !== '0'; } catch { return true; } };
      function paint() {
        if (!last) return;
        const { row, tile, deviceRow } = HubUI;
        top.innerHTML = HubUI.flash(flash);
        const scrollTop = B.$('.settings-body').scrollTop;
        if (active === 'pause') {
          content.innerHTML = `<div class="group">${pauseRow(last.pause)}</div><p class="note">Running steps finish. No new builders, planners or pulls start on any board until then, as when usage reaches the pause line.</p>`;
        } else if (active === 'notifications') {
          content.innerHTML = `<div class="group">${deviceRow(device.state(last.device), { compact: true })}${notificationRows(last)}</div>`;
        } else if (active === 'appearance') {
          content.innerHTML = `<div class="group"><div class="row field"><label class="body"><span class="text"><span class="title">OLED mode</span><span class="sub wrap">Applies in dark mode. Saved on this device.</span></span><input type="checkbox" id="oledOn" class="toggle"${oled() ? ' checked' : ''}></label></div></div>`;
        } else if (active === 'quiet') {
          content.innerHTML = quietRows(last.quiet);
        } else if (active === 'linear') {
          if (tokenSlot) tokenSlot.set(last.linear);
          else {
            tokenSlot = LinearKey.mount(content, { kind: 'linear', state: last.linear,
              saved(out) { last = out; flash = null; paint(); ctx.sidebarChanged?.(); },
              busy: (on) => LinearKey.doneBusy(modal.querySelectorAll('[data-settings-dismiss]'), on) });
          }
        } else if (active === 'slack') {
          // docs/adr/2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md: how Claude's Slack
          // connector answers the hub (hub/views.mjs slackWords), then the reactions and signature (slack-emoji.js).
          if (!emojiSlot) {
            content.innerHTML = '<div class="slack-status"></div><div class="slack-emoji"></div>';
            emojiSlot = SlackEmoji.mount(B.$('.slack-emoji'));
          }
          const s = last.slack;
          B.$('.slack-status').innerHTML = `<div class="group">${row({ icon: tile('slack', s.refused ? 'var(--color-danger)' : 'var(--color-quiet)'), title: esc(s.title),
            sub: `${s.down ? `<span class="st down">${esc(s.down)}</span> · ` : ''}${esc(s.sub)}`, wrap: true })}</div>`;
        } else if (active === 'devices') {
          content.innerHTML = devices ? deviceRows(devices, { confirming, removing, unblocking }) : `<p class="note">${devicesOffline ? 'Offline. Is the host awake?' : 'Loading…'}</p>`;
        } else if (active === 'closed') {
          content.innerHTML = `<div class="group">${(last.closed || []).length ? last.closed.map((b) => closedRow(b, { pending, failed })).join('') : '<p class="note">No closed boards.</p>'}</div>`;
        }
        const shown = closedSheet.open && (last.closed || []).find((b) => b.route === shownClosed);
        if (closedSheet.open && !shown) { deleteSheet.close(); closedSheet.close(); }
        if (shown) {
          B.$('#closedTitle').textContent = shown.title;
          B.$('.closed-content').innerHTML = closedDetail(shown);
        }
        B.$('.alerts-content').innerHTML = alertsRows(last.alerts);
        B.$('.reminders-content').innerHTML = remindersRows(last.reminders);
        pickers.painted();
        B.$('.settings-body').scrollTop = scrollTop;
        const summaries = {
          pause: last.pause.summary,
          devices: devices ? `${devices.devices.length} signed in${devices.blocked.length ? ` · ${devices.blocked.length} blocked` : ''}` : devicesOffline ? 'Offline' : 'Loading…',
          notifications: [last.on.on ? 'Pushes on' : 'Pushes off', last.snoozed?.summary, last.weekends.on ? 'Off on weekends' : '', deviceSummary()].filter(Boolean).join(' · '),
          appearance: oled() ? 'OLED mode on' : 'OLED mode off',
          quiet: last.quiet.summary,
          rules: last.rules.length ? `${last.rules.length} rule${last.rules.length === 1 ? '' : 's'}` : 'None yet',
          closed: last.closed?.length ? `${last.closed.length} closed` : 'No closed boards',
        };
        for (const [id] of sections) B.$(`[data-summary="${id}"]`).textContent = summaries[id];
        if (active !== 'rules') return;
        const rulesBox = B.$('#hubRules');
        const json = JSON.stringify(last.rules);
        if (!rules) {
          rules = RulesEditor.mount(rulesBox, {
            rules: last.rules, buttons: { primary: 'btn', quiet: 'btn quiet', icon: 'btn quiet' },
            empty: 'No rules for every board yet.', placeholder: 'Add a rule, such as: Screenshots in every PR that changes a page',
            async save(body) {
              const r = await fetch('/_hub/settings/rules', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
              const out = await r.json().catch(() => ({}));
              if (!r.ok) throw new Error(out.error || 'Could not save. Is the host awake?');
              const n = out.events.length;
              last.rules = out.rules;
              B.$('[data-summary="rules"]').textContent = out.rules.length ? `${out.rules.length} rule${out.rules.length === 1 ? '' : 's'}` : 'None yet';
              rulesJSON = JSON.stringify(out.rules);
              return { rules: out.rules, message: !out.changed ? 'Nothing changed.' : `Saved. Sent to ${n} board${n === 1 ? '' : 's'}${out.failed.length ? `; ${out.failed.length} could not take it.` : '.'}` };
            },
          });
          rulesJSON = json;
        } else if (json !== rulesJSON && !rulesBox.hasAttribute('data-dirty')) {
          rules.set(last.rules);
          rulesJSON = json;
        }
      }

      // hub-kit.js device() titles its row 'This device' only where this device can take pushes.
      function deviceSummary() {
        const d = device.state('');
        if (!d) return '';
        if (d.title !== 'This device') return d.title;
        return d.sub?.startsWith('On') ? 'This device on' : 'This device off';
      }

      function closeModal(restore = true) {
        if (alertsSheet.open) alertsSheet.close();
        if (remindersSheet.open) remindersSheet.close();
        if (deleteSheet.open) deleteSheet.close();
        if (closedSheet.open) closedSheet.close();
        unfitModal?.(); unfitModal = null;
        modal.close();
        tokenSlot?.destroy(); tokenSlot = null;
        emojiSlot?.destroy(); emojiSlot = null;
        content.innerHTML = '';
        rules = null;
        confirming = null;
        active = null;
        if (restore && returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
      }
      // Also used by shell.js for legacy links, pushes, back and forward. Replacing the URL keeps Hub's history.
      B.openSettings = async (view, opener) => {
        const id = sectionOf(view?.hash);
        if (active && id !== active && modal.querySelector('[data-dirty]')) {
          if (!(await BoardDialogs.confirm('Leave without saving? Your unsaved edits here will be lost.'))) return false;
          if (!B.alive()) return false;
        }
        if (id !== active) {
          closeModal(!id);
          active = id;
          if (id) {
            returnFocus = opener || B.$(`#${id}`);
            B.$('#hubSettingsTitle').textContent = [...sections, ...keys].find(([section]) => section === id)[1];
            B.$('.settings-head .muted').textContent = keys.some(([key]) => key === id) ? 'Integrations' : 'Hub settings';
            content.innerHTML = id === 'rules' ? '<div id="hubRules" class="rules-box"></div>' : '<p class="note">Loading…</p>';
            if (id === 'devices') loadDevices();
            flash = null;
            paint();
            unfitModal = BoardDialogs.fitSheet(modal);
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
      const dismiss = () => {
        if (!tokenSlot?.busy()) { B.openSettings({ kind: 'hub' }); return; }
        tokenSlot.settled().then(() => { if (B.alive()) B.openSettings({ kind: 'hub' }); });
      };
      B.on(modal, 'cancel', (e) => { e.preventDefault(); dismiss(); });
      B.on(root, 'click', (e) => {
        const opener = e.target.closest?.('[data-settings-open]');
        if (opener) { B.openSettings({ hash: `#${opener.dataset.settingsOpen}` }, opener); return; }
        if (e.target.closest?.('[data-alerts-open]')) { BoardUI.openSheet(alertsSheet); return; }
        if (e.target.closest?.('[data-alerts-dismiss]')) { alertsSheet.close(); return; }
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
      B.atUnmount(BoardUI.swipeToDismiss(alertsSheet));
      B.atUnmount(BoardUI.swipeToDismiss(remindersSheet));
      B.atUnmount(BoardUI.swipeToDismiss(closedSheet));
      B.atUnmount(BoardUI.swipeToDismiss(deleteSheet));
      B.on(alertsSheet, 'click', (e) => { if (BoardUI.onBackdrop(e, alertsSheet)) alertsSheet.close(); });
      B.on(remindersSheet, 'click', (e) => { if (BoardUI.onBackdrop(e, remindersSheet)) remindersSheet.close(); });
      B.on(closedSheet, 'click', (e) => { if (BoardUI.onBackdrop(e, closedSheet)) closedSheet.close(); });
      B.on(deleteSheet, 'click', (e) => { if (BoardUI.onBackdrop(e, deleteSheet)) deleteSheet.close(); });
      const releaseDelete = () => { unfitDelete?.(); unfitDelete = null; };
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
        const unfit = BoardDialogs.fitSheet(deleteSheet);
        BoardUI.openSheet(deleteSheet);
        const unfocus = BoardDialogs.focusField(deleteTyped);
        unfitDelete = () => { unfit(); unfocus(); };
      }
      B.on(deleteTyped, 'input', () => { deleteConfirm.disabled = deleteTyped.value !== deleting.title; });
      B.on(B.$('#deleteForm'), 'submit', (e) => {
        e.preventDefault();
        if (pending || deleteTyped.value !== deleting?.title) return;
        deleteSheet.close();
        closedSheet.close();
        act(deleting.route, 'delete');
      });
      const device = HubKit.device(B, { paint, changed: () => ctx.sidebarChanged?.() });
      device.ready.then(() => { if (B.alive()) paint(); });
      // Reopens or deletes the closed board at route, its row reading reopening… or deleting… until the hub answers.
      async function act(route, kind) {
        pending = { route, act: kind };
        delete failed[route];
        flash = null;
        paint();
        try {
          const r = await fetch(`/_hub/${kind}-board`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ route }) });
          const out = await r.json();
          if (!r.ok) throw new Error(out.error || `Could not ${kind} the board.`);
          last.closed = (last.closed || []).filter((b) => b.route !== route);
          ctx.sidebarChanged?.();
          if (kind === 'reopen') flash = { text: 'Board reopened. Its recorded session is resuming.' };
        } catch (error) { failed[route] = { act: kind, error: error.message || `Could not ${kind} the board. Is the host awake?` }; }
        pending = null;
        if (B.alive()) paint();
      }
      // The signed-in and blocked devices, read with each settings refresh and after a Remove or Unblock.
      async function loadDevices() {
        try {
          const r = await fetch('/_hub/devices', { headers: { accept: 'application/json' } });
          if (!r.ok) throw new Error();
          const out = await r.json();
          devices = { devices: out.devices, blocked: out.blocked };
          devicesOffline = false;
        } catch { devicesOffline = true; }
        if (B.alive()) paint();
      }
      // Lets the blocked client try a PIN again (DELETE /_hub/blocked/<key>); one already unblocked (404) drops off as
      // the list reloads.
      async function unblockDevice(key) {
        const b = devices.blocked.find((x) => x.key === key);
        const name = b?.name || b?.ip || 'that device';
        unblocking = key;
        flash = null;
        paint();
        const r = await fetch(`/_hub/blocked/${encodeURIComponent(key)}`, { method: 'DELETE', headers: { accept: 'application/json' } }).catch(() => null);
        if (!r?.ok && r?.status !== 404) flash = { text: `Could not unblock ${name}. Is the host awake?`, error: true };
        unblocking = null;
        await loadDevices();
      }
      // Signs the device out (DELETE /_hub/devices/<id>); one already gone (404) drops off as the list reloads.
      async function removeDevice(id) {
        const name = devices.devices.find((d) => d.id === id)?.name || 'that device';
        removing = id;
        confirming = null;
        flash = null;
        paint();
        const r = await fetch(`/_hub/devices/${encodeURIComponent(id)}`, { method: 'DELETE', headers: { accept: 'application/json' } }).catch(() => null);
        if (!r?.ok && r?.status !== 404) flash = { text: `Could not remove ${name}. Is the host awake?`, error: true };
        removing = null;
        await loadDevices();
      }
      B.on(root, 'click', (e) => {
        const remove = e.target.closest?.('[data-device-remove]');
        if (remove) { confirming = remove.dataset.deviceRemove; paint(); return; }
        if (e.target.closest?.('[data-device-cancel]')) { confirming = null; paint(); return; }
        const confirm = e.target.closest?.('[data-device-confirm]');
        if (confirm && !removing) removeDevice(confirm.dataset.deviceConfirm);
        const unblock = e.target.closest?.('[data-device-unblock]');
        if (unblock && !unblocking) unblockDevice(unblock.dataset.deviceUnblock);
      });
      B.on(root, 'click', async (e) => {
        if (e.target.closest?.('[data-closed-dismiss]')) { closedSheet.close(); return; }
        if (e.target.closest?.('[data-delete-cancel]')) { deleteSheet.close(); return; }
        const opener = e.target.closest?.('[data-closed-open]');
        if (opener) {
          if (pending) return;
          shownClosed = opener.dataset.closedOpen;
          BoardUI.openSheet(closedSheet);
          paint();
          return;
        }
        const retry = e.target.closest?.('[data-closed-retry]');
        if (retry) { if (!pending && failed[retry.dataset.closedRetry]) act(retry.dataset.closedRetry, failed[retry.dataset.closedRetry].act); return; }
        const button = e.target.closest?.('[data-closed-reopen], [data-closed-delete]');
        if (!button || pending) return;
        const kind = button.dataset.closedDelete ? 'delete' : 'reopen';
        const board = (last.closed || []).find((b) => b.route === (button.dataset.closedDelete || button.dataset.closedReopen));
        if (!board) return;
        if (kind === 'delete') { askDelete(board); return; }
        if (!(await BoardDialogs.confirm(reopenConfirm(board))) || !B.alive() || pending) return;
        closedSheet.close();
        act(board.route, kind);
      });
      B.on(root, 'change', async (e) => {
        const on = e.target;
        if (on.id === 'oledOn') {
          try { localStorage.setItem('hub:oled', on.checked ? '1' : '0'); } catch {}
          if (on.checked) document.documentElement.dataset.oled = ''; else delete document.documentElement.dataset.oled;
          paint();
          return;
        }
        if (on.id !== 'notifyOn') return;
        if (on.checked || await BoardDialogs.confirm(on.dataset.confirm)) on.form.requestSubmit();
        else on.checked = true;
      });
      const forms = HubKit.forms(B, {
        answer(out) {
          last = out;
          flash = null;
          paint();
          ctx.sidebarChanged?.();
        },
        fail(message) {
          flash = { text: message, error: true };
          paint();
        },
      });
      B.refreshSettings = HubKit.live(B, {
        url: () => '/_hub/api/settings',
        paint(d) {
          if (!d) { if (!last) top.innerHTML = '<p class="note">Offline. Is the host awake?</p>'; return; }
          last = d;
          paint();
          loadDevices();
        },
        busy: () => Boolean(pending) || Boolean(removing) || Boolean(unblocking) || device.busy() || forms.busy() || Boolean(root.querySelector('dialog[open], [data-dirty], input:focus, textarea:focus')),
      });
      paint();
      B.openSettings(ctx.view);
    }),
  };
})();
