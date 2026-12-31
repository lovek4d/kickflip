// The hub page, /_hub/, a view of the app shell (shell.js): the New strip, the Usage card with Claude model and Codex share, Health,
// Integrations (readiness.mjs words), then hub settings summary rows ([hub settings open as modals](docs/adr/2026-11-01-1221-hub-settings-open-as-modals.md)). Health carries the Keep awake toggle, and Linear's and Slack's Integrations rows
// a button that opens their key modal ([Linear and Slack keys open in modals from their Integrations rows](docs/adr/2026-11-09-2230-linear-and-slack-keys-open-in-modals-from-their-integrations-rows.md)). The Hub row carries Restart hub while the hub runs older code than its files. Health comes from GET /_hub/api/hub.
// The sidebar alone lists the sites ([the Hub page lists no boards or pages](docs/adr/2026-12-19-1200-the-hub-page-lists-no-boards-or-pages.md)).
// Its data refreshes on the hub's signal while it shows (hub-kit.js live). Hub settings › Devices' Show PIN opens Sign in a
// device, a dialog over that modal with the hub's address and a 60-second PIN for another device to type
// (docs/adr/2026-11-19-0130-a-device-signs-in-with-a-60-second-pin-and-three-misses-block-it.md,
// docs/adr/2026-11-19-0630-the-pin-page-signs-in-at-the-eighth-digit-and-devices-holds-sign-in-a-device.md).
(function () {
  // The last data, which a return to the view paints at once.
  let last = null;
  const { esc, loginRow, editBox, leaveBox } = HubUI;

  // docs/adr/2026-11-12-2345-a-haiku-router-files-each-incoming-request-on-a-board.md: the requests the hub's router
  // is placing or has placed (hub/router.mjs routedRows), newest first, on the board's own New strip.
  // It draws nothing while there is no row, as on a board.
  const routedHtml = (rows, open) => (rows.length
    ? `<section class="new-strip routed" aria-label="New">${BoardUI.newStrip(rows.map((routed) => ({ id: routed.id, routed })), { open, label: 'New' })}</section>\n` : '');
  // The tasks the hub page's former New task box never got to the hub (neverSent below): each one's words and its files'
  // names, with Copy and Dismiss.
  const neverSentHtml = (tasks) => (tasks.length ? `<section class="never-sent"><h2 class="label">Never sent</h2><div class="group">${tasks.map((m) => {
    const files = [...(m.files || []), ...(m.uploads || [])].map((f) => f.name).join(', ');
    const id = esc(m.sendId);
    return HubUI.row({ title: esc(m.text), sub: `${files ? `Files: ${esc(files)} · ` : ''}${m.text ? `<button type="button" class="link" data-copy-unsent="${id}">Copy</button> · ` : ''}<button type="button" class="link" data-drop-unsent="${id}">Dismiss</button>` });
  }).join('')}</div><p class="note">These tasks never reached the hub, and New task is on each board now. Copy one into the board you want it on.</p></section>\n` : '');

  function integrationsHtml(integrations) {
    const { row, tile } = HubUI;
    const fixHtml = (fix) => fix.command ? `<code>${esc(fix.command)}</code>` : esc(fix.text);
    // Notifications' row leads to Devices, where each device's are turned on and off.
    const manage = (it) => it.manage ? '<span class="links"><button type="button" class="link" data-settings-open="devices" aria-haspopup="dialog">Manage in Devices</button></span>' : '';
    // Linear and Slack carry a key button in every state: Set up while off, Configure once on.
    const keyButton = (it) => it.keyButton ? `<button type="button" class="btn quiet" data-settings-open="${esc(it.id)}" aria-haspopup="dialog">${esc(it.keyButton)}</button>` : '';
    const missingLinks = (it) => it.fix || it.waits
      ? `<span class="links">${it.fix ? `<span class="rd-fix">${fixHtml(it.fix)}</span>` : ''}${it.waits ? `<span class="rd-waits">${esc(it.waits)}</span>` : ''}</span>` : '';
    // GitHub's row while its rate limit holds is red, a fault, and says when it resets
    // (docs/adr/2026-11-09-1626-gh-refuses-while-githubs-hourly-limit-holds.md).
    // Any other row that isn't ready is orange, whatever the reason, and one with a grey word is grey: the tailnet, Linear or
    // Slack while it is off, or Slack until it first answers (docs/adr/2026-12-22-1212-linear-and-slack-start-off.md).
    const tone = (it) => it.limited ? 'var(--color-danger)' : it.ready || it.grey ? 'var(--color-quiet)' : 'var(--color-notice)';
    const rows = integrations.map((it) => row({ icon: tile(it.id, tone(it)), title: esc(it.name), trail: keyButton(it),
      sub: it.grey ? `<span class="st off">${esc(it.grey)}</span> · ${esc(it.detail)}${missingLinks(it)}`
        : it.ready ? `<span class="st ok">ready</span> · ${esc(it.detail)}${manage(it)}`
        : `${it.limited ? '<span class="st down">rate limited</span>' : '<span class="st wait">not ready</span>'} · ${esc(it.missing)}${missingLinks(it)}${manage(it)}` })).join('');
    return `<h2 class="label" id="integrations">Integrations</h2><div class="group">${rows}</div>
<p class="note">A feature that needs an integration stays off until it’s ready, and says why.</p>
`;
  }

  // Keep awake (docs/adr/2026-11-09-1200-keep-awake-is-a-toggle-that-holds-the-mac-awake-only-on-ac-power.md): grey while off, orange while on as the machine working
  // (docs/adr/2026-11-01-1817-colour-says-whos-waiting.md). Unchecked posts nothing, which the hub reads as off. Off macOS it says why instead of a toggle.
  const AWAKE_NOTE = 'Runs <code>caffeinate -s</code> on the host so it doesn’t sleep while boards work, only while it is on AC power. On battery it holds nothing. The screen can still turn off.';
  const awakeRow = (a) => a.unsupported
    ? HubUI.row({ icon: HubUI.tile('coffee', 'var(--color-quiet)'), title: 'Keep awake', sub: esc(a.unsupported), attrs: ' id="keep-awake"' })
    : `<form class="row field" id="keep-awake" method="post" action="/_hub/settings/keep-awake">${HubUI.tile('coffee', a.on ? 'var(--color-notice)' : 'var(--color-quiet)')}<label class="body"><span class="text"><span class="title">Keep awake</span><span class="sub">${AWAKE_NOTE}</span></span><input type="checkbox" id="awake" name="keep_awake" value="on" class="toggle" data-submit${a.on ? ' checked' : ''}></label></form>`;

  // Restart hub, while the hub runs older code than its files (hub/views.mjs hubView's hub.restart). It waits (ui.js BUSY)
  // from the tap until the hub answers with its new code and the page reloads.
  const restartHubButton = (busy) => `<button type="button" class="btn quiet restart-btn" id="restart-hub" data-restart-hub${busy ? BoardUI.BUSY : ''}>Restart hub</button>`;

  function html(d, { flash, restartingHub, unsent, open }) {
    const { row, tile } = HubUI;
    const usage = HubUI.usageCard(d.usage, d.codex, d.pause, d.claude) + HubUI.boardDefaultsCard(d.boardDefaults) + HubUI.capacityCard(d.capacity) + HubUI.priorityCard(d.priority);
    // The status word is plain text, except while the hub runs older code: then it opens the Restart hub confirm and waits like that button.
    const word = d.hub.restart
      ? `<button type="button" class="st ${esc(d.hub.tone)}" data-restart-hub${restartingHub ? BoardUI.BUSY : ''}>${esc(d.hub.word)}</button>`
      : `<span class="st ${esc(d.hub.tone)}">${esc(d.hub.word)}</span>`;
    const top = `${HubUI.flash(flash)}${HubUI.pauseBanner(d.pause)}${neverSentHtml(unsent)}${routedHtml(d.routed || [], open)}`;
    return `${top}${usage}<h2 class="label"${top || usage ? '' : ' style="margin-top:4px"'}>Health</h2>
<div class="group">${row({ icon: tile('power', { ok: 'var(--color-success)', wait: 'var(--color-notice)' }[d.hub.tone] || 'var(--color-danger)'), title: 'Hub', sub: `${word} ·${esc(d.hub.detail)}`,
    trail:d.hub.restart ? restartHubButton(restartingHub) : '' })}
${HubUI.machineRow(d.pause.machine)}
${awakeRow(d.awake)}
${d.empty ? row({ title: 'No sites yet', sub: 'In a Claude session, run <code>/kickflip &lt;route&gt;</code>.' }) : ''}</div>
${integrationsHtml(d.integrations)}<p class="note">The hub runs every site and restarts one that stops. A board's links are what the hub owes it: GitHub polling, the fetch of its repo, events (its session and a watcher run, or the hub can start it) and reviewer links.</p>`;
  }

  // The version line is a link to the website, then / and a button (not the link): a tap on the version checks npm now and pulls what it finds (POST /_hub/check-update), answering in
  // place (updateNote). A newer version npm has shows beside the version, old > new (new), whatever the auto update box says.
  // The box sits on the line under it; a clone never pulls, so it has no box.
  const footer = (d, note = null) => {
    const { latest, auto, clone } = d.update;
    const version = `<button type="button" class="version" data-check-update>${esc(d.version)}${latest ? ` &gt; <span class="new">${esc(latest)} (new)</span>` : ''}${note ? ` <span class="update-note ${note.kind}" role="status">${esc(note.text)}</span>` : ''}</button>`;
    return `<footer><span class="host">${esc(d.host)}</span><span class="foot-brand"><a href="https://kickflip.sh">kickflip.sh</a> / ${version}</span>${clone ? '' : `<label class="auto-update"><input type="checkbox" data-auto-update${auto ? ' checked' : ''}> auto update</label>`}</footer>`;
  };
  // What the hub's answer to a version tap says (hub/upgrade.mjs check()): the note's kind colours it, its text is the words.
  const updateNote = (out) => ({
    clone: { kind: 'info', text: `${out.commit} · pulls with main` },
    same: { kind: 'info', text: 'up to date' },
    pulling: { kind: 'pulling', text: `pulling ${out.latest}…` },
    failed: { kind: 'failed', text: `check failed: ${out.error}` },
  })[out.state];

  // iOS shows an app badge only in a Home Screen app with notifications allowed; elsewhere this does nothing.
  function badge(n) {
    if (!('setAppBadge' in navigator)) return;
    try { (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {}); } catch { /* not allowed here */ }
  }

  // docs/adr/2026-11-19-0130-a-device-signs-in-with-a-60-second-pin-and-three-misses-block-it.md
  // Sign in a device's body: the hub's address, the PIN as two groups of four, and a bar draining over the PIN's 60
  // seconds, orange from 10 s left. renewed marks a PIN that replaced one at 0, which reads fresh for its first seconds;
  // error, the hub's refusal to make one, with Try again.
  const PIN_LIFE = 60;
  function pinBody(pin, left, { renewed = false, error = null } = {}) {
    if (error) return `<p class="note pin-error">${esc(error)}</p><div class="pin-actions"><button type="button" class="btn" data-pin-retry>Try again</button></div>`;
    if (!pin) return '<p class="note">Making a PIN…</p>';
    const fresh = renewed && left > PIN_LIFE - 5;
    return `<p class="pin-say">On the new device, open</p><div class="pin-addr">${esc(pin.address)}</div>
<p class="pin-say">then type this PIN</p><div class="pin-digits${fresh ? ' fresh' : ''}">${esc(pin.pin.slice(0, 4))} ${esc(pin.pin.slice(4))}</div>
<div class="pin-drain${left <= 10 ? ' low' : ''}"><i style="width:${(left / PIN_LIFE) * 100}%"></i></div><div class="pin-count"><span>PIN expires in ${left} s</span><span>new PIN follows</span></div>
<p class="note">${fresh ? 'Fresh PIN: the one before it no longer works.' : 'Closing this dialog voids the PIN.'}</p>`;
  }
  const pinModalMarkup = () => `<dialog class="settings-modal hub-modal pin-modal" id="pinModal" aria-labelledby="pinTitle">${globalThis.BoardUI.sheetHead({ id: 'pinTitle', title: 'Sign in a device', close: 'data-pin-dismiss' })}<div class="set settings-body"><div class="pin-content"></div></div></dialog>`;

  (globalThis.AppViews ||= {}).hub = {
    className: 'hub-view view-hub',
    title: () => 'Hub',
    markup: () => `${BoardUI.header({ lead: 'logo', title: 'Hub', time: 'now' })}
<main class="has-top"><div class="claude-login"></div><div class="hub-status"></div><section class="hub-settings">${HubSettings.markup()}</section><div class="hub-foot"></div></main>
${globalThis.RunsSheet.markup()}${pinModalMarkup()}`,

    create: (root, siteRoot, ctx) => BoardView.page(root, siteRoot, (B) => {
      const main = B.$('.hub-status');
      const { changes } = globalThis.BoardUI;
      const dismissal = (id) => `dismiss ${id}`;
      // A change in a settings modal can start or end the hold the banner shows.
      const settings = HubSettings.create(B.$('.hub-settings'), siteRoot, { ...ctx, sidebarChanged: () => { ctx.sidebarChanged?.(); load(); } });
      settings.mount();
      B.atUnmount(() => settings.unmount());
      B.on(B.$('#refresh'), 'click', () => settings.B.refreshSettings?.());
      // Whether the hub's live answer has come; until then the page may show a saved copy.
      let live = false;
      // The X on a routed row, or following its link to the card, dismisses it on the hub, so every device's strip drops it
      // (router.mjs dismissRow). No confirm, as a board's New strip has none. The strip repaints after the click, so the
      // browser follows the link as it was drawn.
      B.on(root, 'click', (ev) => {
        const b = ev.target.closest('.routed [data-dismiss-row]');
        if (!b || !last) return;
        const id = b.dataset.dismissRow;
        changes.send({ url: '/_hub/api/dismiss-row', name: dismissal(id), keepalive: true, body: { id } }).then(({ ok }) => {
          if (ok) last = { ...last, routed: last.routed.filter((r) => r.id !== id) };
          load();
        });
        B.later(0, paint);
      });
      // docs/adr/2026-11-21-2300-each-board-takes-a-routed-ask-or-passes-it-down-haikus-ranking.md: a board picked on a row
      // no board took puts its ask there (router.mjs placeRow); the row repaints from the hub, reading Placed on it, or a
      // toast says why it couldn't.
      B.on(root, 'change', async (ev) => {
        const s = ev.target.closest('.routed select[data-place-row]');
        if (!s?.value) return;
        const route = s.value;
        const id = s.dataset.placeRow;
        const { ok, why, replaced } = await changes.send({ url: '/_hub/api/place-row', name: `place ${id}`, at: s, value: route, quiet: true, body: { id, route } });
        if (replaced || !B.alive()) return;
        if (!ok) { B.toast(`Couldn’t put it on /${route}: ${why}`); paint(); }
        load();
      });
      // [The hub page's New lists only the router's requests](../../docs/adr/2026-12-24-1220-the-hub-pages-new-lists-only-the-routers-requests.md):
      // the tasks this browser's store still holds from the hub page's former New task box, each {sendId, text, files?,
      // uploads?}, less those the hub lists. Copy takes a task's words; Dismiss, after a confirm, drops it from the store.
      const neverSent = () => B.store.get('outbox', []).filter((m) => !last?.routed?.some((r) => r.id === m.sendId));
      B.on(root, 'click', async (ev) => {
        const b = ev.target.closest('[data-copy-unsent], [data-drop-unsent]');
        if (!b) return;
        const { copyUnsent, dropUnsent } = b.dataset;
        if (copyUnsent) {
          const { text } = neverSent().find((m) => m.sendId === copyUnsent);
          // A page served over plain http has no clipboard.
          (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(() => B.toast('Copied'), () => B.toast('Couldn’t copy. Select the words instead.'));
          return;
        }
        if (!(await BoardDialogs.confirm('Dismiss this task? It never reached the hub, so its words go for good.')) || !B.alive()) return;
        B.store.set('outbox', B.store.get('outbox', []).filter((m) => m.sendId !== dropUnsent));
        paint();
      });
      let flash = null;
      B.openSettings = (...args) => settings.B.openSettings(...args);
      // Restart hub asks the host to restart the hub service (POST /_hub/restart-hub), then waits for the hub to answer
      // with other code than it ran (its x-hub-code) and reloads the app; past HUB_WAIT tries it says how to restart by hand.
      let restartingHub = false;
      const HUB_WAIT = 120; // poll: restart-hub-wait
      async function restartHub() {
        if (restartingHub || !(await BoardDialogs.confirm('This restarts the hub on the host so it runs the code in its files. Its pages stop answering until it’s back, then this page reloads. Restart the hub?'))) return;
        restartingHub = true;
        flash = null;
        paint();
        let out = null, before = null;
        try {
          const r = await fetch('/_hub/restart-hub', { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body: '{}' });
          out = await r.json().catch(() => null);
          if (!r.ok || !out) throw new Error();
          before = r.headers.get('x-hub-code');
        } catch {
          restartingHub = false;
          flash = { text: out?.error || 'Could not restart the hub. Is the host awake?', error: true };
          if (B.alive()) paint();
          return;
        }
        for (let i = 0; i < HUB_WAIT && B.alive(); i++) {
          await new Promise((resolve) => setTimeout(resolve, 1000));
          try {
            const r = await fetch('/_hub/api/hub', { cache: 'no-store', headers: { accept: 'application/json' } });
            const code = r.headers.get('x-hub-code');
            if (r.ok && code && code !== before) return AppShell.reload();
          } catch { /* the hub is down while it restarts */ }
        }
        restartingHub = false;
        flash = { text: `The hub hasn’t come back. On the host, run ${out.command}`, error: true };
        if (B.alive()) paint();
      }
      // A tap on the version asks the hub to check npm now and shows the answer beside it until the next tap. The pull that may follow
      // is the hub's state, not the tapping page's: every page draws pulling (orange), failed with its reason (red) from the hub's
      // update.pull, so a page opened or reloaded mid-pull, or on another device, reads what the tapping page does. While a pull runs
      // the page reads the hub every 2 seconds, the hub being down meanwhile (it restarts); once the hub runs another version the
      // version row shows it and the reading stops; past PULL_WAIT tries it says the hub hasn't come back. The page never asks for a
      // reload: the sidebar's New version banner does, when the app itself changed.
      // docs/adr/2026-11-16-2345-the-hub-reports-its-pull-and-the-page-reads-it.md
      let updateText = null;
      let following = false;
      let stalled = false;
      const PULL_WAIT = 330;
      const pullNote = () => {
        const pull = last?.update?.pull;
        if (pull?.state === 'failed') return { kind: 'failed', text: `update failed: ${pull.error}` };
        if (stalled) return { kind: 'failed', text: 'the hub hasn’t come back. Is the host awake?' };
        if (pull?.state === 'pulling') return { kind: 'pulling', text: `pulling ${pull.latest}…` };
        return null;
      };
      // A tap's own "pulling" is the hub's pull and goes with it: once the hub reads idle on the old version, the pull is over.
      const shownUpdate = () => pullNote() || (updateText?.kind === 'pulling' ? null : updateText);
      async function followPull() {
        if (following) return;
        following = true;
        const from = last?.version;
        let i = 0;
        for (; i < PULL_WAIT && B.alive(); i++) {
          await new Promise((resolve) => setTimeout(resolve, 2000));
          try {
            const r = await fetch('/_hub/api/hub', { cache: 'no-store', headers: { accept: 'application/json' } });
            if (!r.ok) continue;
            const data = await r.json();
            stalled = false;
            answers.offer(data);
            if (last.update?.pull?.state === 'failed' || last.version !== from) break;
          } catch { /* the hub is down while it restarts */ }
        }
        if (i === PULL_WAIT) { stalled = true; if (B.alive()) paint(); }
        following = false;
      }
      async function checkUpdate() {
        if (['checking', 'pulling'].includes(shownUpdate()?.kind)) return;
        updateText = { kind: 'checking', text: 'checking…' };
        paint();
        const { ok, out, already, why } = await changes.send({ url: '/_hub/check-update', at: B.$('[data-check-update]'), quiet: true, body: {} });
        updateText = !ok ? { kind: 'failed', text: `could not check: ${why}` } : already ? null : updateNote(out);
        if (ok && out.state === 'pulling') {
          last = { ...last, update: { ...last.update, pull: { state: 'pulling', latest: out.latest } } };
          followPull();
        }
        if (B.alive()) { paint(); if (already) load(); }
      }
      // docs/adr/2026-11-19-0130-a-device-signs-in-with-a-60-second-pin-and-three-misses-block-it.md
      // Devices' Show PIN opens the PIN dialog and asks the hub for a PIN (POST /_hub/pins). Each second
      // redraws the countdown; at 0 the old PIN is voided (DELETE /_hub/pins/<pin>) and a new one asked for. The
      // dialog closing, however it closes, voids the live PIN and drops an answer still on its way; the page going away
      // voids it too (pagehide, with keepalive so the request outlives the page).
      const pinModal = B.$('#pinModal');
      let pin = null, pinError = null, renewed = false, ticker = null, asking = 0;
      // Sent until the hub has it (changes.js), as a PIN still good is a way in. Each is a change of its own, named by when
      // it runs out, as its digits are a secret.
      const voidPin = (p, keepalive = false) => changes.send({ url: `/_hub/pins/${encodeURIComponent(p.pin)}`, method: 'DELETE', name: `sign-in PIN until ${p.until}`, tap: true, quiet: true, keepalive });
      const pinLeft = () => Math.max(0, Math.min(PIN_LIFE, Math.ceil((pin.until - Date.now()) / 1000)));
      const paintPin = () => { B.$('.pin-content').innerHTML = pinBody(pin, pin ? pinLeft() : 0, { renewed, error: pinError }); };
      async function askPin() {
        const ask = ++asking;
        pinError = null;
        let out = null;
        try {
          const r = await globalThis.BoardUI.hubChange('/_hub/pins', { headers: { accept: 'application/json' } });
          out = await r.json().catch(() => null);
          if (!r.ok || !out?.pin) throw new Error();
        } catch {
          if (ask === asking) { pinError = out?.error || 'Could not make a PIN. Is the host awake?'; paintPin(); }
          return;
        }
        if (ask !== asking) { voidPin(out); return; }
        pin = out;
        paintPin();
      }
      function tick() {
        if (!pin) return;
        paintPin();
        if (pinLeft() > 0) return;
        const old = pin;
        pin = null;
        renewed = true;
        voidPin(old);
        askPin();
      }
      function openPin() {
        if (pinModal.open) return;
        pin = null;
        pinError = null;
        renewed = false;
        paintPin();
        BoardUI.openSheet(pinModal);
        ticker = setInterval(tick, 1000); // poll: pin-countdown
        askPin();
      }
      function stopPin() {
        clearInterval(ticker);
        ticker = null;
        asking += 1;
        if (pin) voidPin(pin);
        pin = null;
      }
      B.on(pinModal, 'close', stopPin);
      B.on(pinModal, 'click', (e) => {
        if (e.target.closest?.('[data-pin-retry]')) askPin();
        if (e.target.closest?.('[data-pin-dismiss]') || (BoardUI.onBackdrop(e, pinModal) && BoardUI.outsideBox(e, pinModal))) pinModal.close();
      });
      B.on(root, 'click', (e) => { if (e.target.closest?.('[data-pin-open]')) openPin(); });
      B.on(globalThis, 'pagehide', () => { if (pin) voidPin(pin, true); });
      B.atUnmount(BoardUI.swipeToDismiss(pinModal));
      B.atUnmount(() => { if (pinModal.open) pinModal.close(); stopPin(); });
      // New remembers its open state as a board's lanes do (app-lanes.js).
      B.atUnmount(globalThis.BoardUI.foldKind({
        has: (d) => d.matches('details.lane') && main.contains(d),
        isOpen: (d) => B.store.get('lanes', {})[d.dataset.lane] ?? true,
        save: (d, open) => B.store.set('lanes', { ...B.store.get('lanes', {}), [d.dataset.lane]: open }),
      }));
      B.on(main, 'click', (e) => {
        const opener = e.target.closest?.('[data-settings-open]');
        if (opener) B.openSettings({ hash: `#${opener.dataset.settingsOpen}` }, opener);
        if (e.target.closest?.('[data-restart-hub]')) restartHub();
        const runs = e.target.closest?.('[data-runs-open]');
        if (runs) runsSheet.open(runs.dataset.runsOpen);
      });
      const foot = B.$('.hub-foot');
      B.on(foot, 'click', (e) => { if (e.target.closest?.('[data-check-update]')) checkUpdate(); });
      B.on(foot, 'change', (e) => {
        if (e.target.matches?.('[data-auto-update]')) answers.save(e.target, '/_hub/settings/auto-update', new URLSearchParams({ auto_update: e.target.checked ? 'on' : 'off' }), { value: e.target.checked, answered: settled });
      });
      // The Claude login row (HubUI.loginRow; hub/claude-reauth.mjs runs the login). It sits outside .hub-status, and the
      // page's repaint leaves it be while its steps are open, so a refresh never drops a pasted code. Open sign-in steps
      // keep their link in the page's store, so a page reloaded while the owner signs in comes back to them.
      const loginBox = B.$('.claude-login');
      let login = { step: null, url: '', code: '', error: '', restarting: false, ...B.store.get('login', null) };
      const paintLogin = () => { if (last?.login) loginBox.innerHTML = loginRow(last.login, login); };
      const setLogin = (change) => {
        login = { ...login, ...change };
        B.store.set('login', login.step === 'steps' ? { step: 'steps', url: login.url } : null);
        paintLogin();
      };
      const loginPost = async (where, body = {}) => {
        const r = await globalThis.BoardUI.hubChange(`/_hub/claude-login/${where}`, { headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify(body) });
        const out = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(out.error || `the hub answered ${r.status}`);
        return out;
      };
      async function openLogin() {
        setLogin({ step: 'starting', url: '', code: '', error: '' });
        try {
          const { url } = await loginPost('start');
          if (B.alive() && login.step === 'starting') setLogin({ step: 'steps', url });
        } catch (e) { if (B.alive() && login.step === 'starting') setLogin({ step: 'failed', error: `Claude’s sign-in didn’t open: ${e.message}` }); }
      }
      async function sendCode() {
        const code = login.code.trim();
        if (!code) { B.toast('Paste the code first.'); return; }
        setLogin({ step: 'waiting' });
        try {
          const out = await loginPost('code', { code });
          if (!B.alive() || login.step !== 'waiting') return;
          last = { ...last, login: out.login };
          setLogin({ step: 'done', restarting: out.restarting });
          load();
        } catch (e) { if (B.alive() && login.step === 'waiting') setLogin({ step: 'failed', error: e.message }); }
      }
      // Cancel or Reauth on open steps ends the hub's login too; a login that finished or failed has none open. It is sent
      // once, as a late one could end a sign-in started since.
      const closeLogin = () => {
        if (login.step !== 'done' && login.step !== 'failed') loginPost('cancel').catch(() => changes.toast('The sign-in wasn’t cancelled on the host. Is it awake?'));
        setLogin({ step: null, url: '', code: '', error: '' });
      };
      B.on(loginBox, 'click', (e) => {
        const act = e.target.closest?.('[data-login]')?.dataset.login;
        if (act === 'reauth') { if (login.step) closeLogin(); else openLogin(); }
        else if (act === 'retry') openLogin();
        else if (act === 'cancel') closeLogin();
        else if (act === 'submit') sendCode();
        // A page served over plain http has no clipboard.
        else if (act === 'copy') (navigator.clipboard ? navigator.clipboard.writeText(login.url) : Promise.reject()).then(() => B.toast('Link copied'), () => B.toast('Couldn’t copy the link'));
      });
      B.on(loginBox, 'input', (e) => { if (e.target.matches?.('.login-code')) login.code = e.target.value; });
      // A #keep-awake link scrolls to Health's Keep awake row once it is drawn.
      let scrollToAwake = ctx.view?.hash === '#keep-awake';
      // [Every number on the hub page can be typed, and the pause line goes down to 1](../../docs/adr/2026-12-31-1127-every-number-on-the-hub-page-can-be-typed-and-the-pause-line-goes-down-to-1.md)
      // A stepper's box (ui-hub.js editBox, leaveBox). Enter leaves it and Esc puts its number back first. While it is
      // typed in, the page holds its redraw (held); leaving redraws once no press is under way, so the click that press
      // ends in still finds what it aimed at.
      let held = false, pressed = false;
      const boxOf = (e) => (e.target.matches?.('.ub-box') ? e.target : null);
      const settingOf = (box) => box.closest('form').getAttribute('action');
      const catchUp = () => { if (held && !pressed) B.later(0, paint); };
      const select = (box) => box.setSelectionRange(0, box.value.length);
      B.on(root, 'pointerdown', () => { pressed = true; }, true);
      for (const type of ['pointerup', 'pointercancel']) B.on(globalThis, type, () => { pressed = false; catchUp(); }, true);
      B.on(main, 'focusin', (e) => { const box = boxOf(e); if (box) { editBox(box); select(box); } });
      // A click puts a caret where it landed, after the focus selected the number.
      B.on(main, 'click', (e) => { const box = boxOf(e); if (box) select(box); });
      B.on(main, 'input', (e) => { const box = boxOf(e); if (box) changes.forget(settingOf(box)); });
      B.on(main, 'keydown', (e) => {
        const box = boxOf(e);
        if (!box || !['Enter', 'Escape'].includes(e.key)) return;
        // Enter would otherwise submit the form by its first button, −.
        e.preventDefault();
        if (e.key === 'Escape') box.value = box.dataset.was;
        box.blur();
      });
      B.on(main, 'focusout', (e) => {
        const box = boxOf(e);
        if (!box) return;
        const why = leaveBox(box);
        if (why) changes.refuse(settingOf(box), why, box);
        catchUp();
      });
      const paint = () => {
        if (!last) return;
        if (!login.step || !loginBox.innerHTML) paintLogin();
        held = Boolean(main.querySelector('.ub-box[data-was]'));
        if (!held) {
          // A Board defaults row keeps the focus its closed sheet gave back.
          const focused = globalThis.document?.activeElement?.getAttribute('data-runs-open');
          const routed = (last.routed || []).filter((r) => !changes.of(dismissal(r.id)));
          main.innerHTML = html({ ...last, routed }, { flash, restartingHub, unsent: neverSent(), open: B.store.get('lanes', {}) });
          if (focused) B.$(`[data-runs-open="${focused}"]`).focus({ preventScroll: true });
        }
        foot.innerHTML = footer(last, shownUpdate());
        changes.draw();
        if (scrollToAwake) { scrollToAwake = false; B.$('#keep-awake')?.scrollIntoView(); }
      };
      const answers = HubKit.answers(B, {
        url: '/_hub/api/hub',
        shown: () => last,
        paint(d) {
          if (!d) { main.innerHTML = '<p class="note">Offline. Is the host awake?</p>'; return; }
          last = d;
          if (!B.alive()) return;
          paint();
          runsSheet.update(d.boardDefaults.runs);
          if (d.update?.pull?.state === 'pulling') followPull();
          badge(Number(d.total) || 0);
        },
      });
      // The settings whose answer is /_hub/api/hub's JSON, which repaints the page in place.
      const REPAINTS = ['/_hub/settings/keep-awake', '/_hub/settings/codex', '/_hub/settings/auto-merge', '/_hub/settings/auto-close', '/_hub/settings/auto-start', '/_hub/settings/pull-issues', '/_hub/settings/linear-mirror',
        '/_hub/settings/tasks-in-progress', '/_hub/settings/resume-up-to', '/_hub/settings/builders-normal-priority', '/_hub/settings/tests-normal-priority','/_hub/settings/pause-at', '/_hub/settings/keep-going'];
      // Whether a submit to action is Pull in issues' default turned on from Off, which asks first (below).
      const pullAsks = (action) => action === '/_hub/settings/pull-issues' && last?.boardDefaults?.auto?.find((v) => v.name === 'pull_issues')?.value === 'off';
      const settled = (out, action) => {
        flash = null;
        if (action.endsWith('/keep-going')) {
          const { kind, until } = out.pause.banner;
          B.toast(kind === 'going' ? `Keep going: work runs past the buffer until ${BoardUI.usageClock(until)}.`
            : kind === 'near-going' ? `Keep going: tasks in progress back to the full cap until ${BoardUI.usageClock(until)}.`
            : kind === 'near' ? 'Stopped: parallel tasks in progress are reduced again.' : 'Stopped: new work waits again.');
        }
        ctx.sidebarChanged?.();
      };
      // The Board defaults rows' sheet, whose sections save on their own.
      const runsSheet = globalThis.RunsSheet.mount(B, B.$('#runsSheet'), { landed(out, action) { if (!out) { load(); return; } answers.offer(out); if (B.alive()) settled(out, action); } });
      if (last) runsSheet.update(last.boardDefaults.runs);
      HubKit.forms(B, {
        answers,
        accepts: (action, form) => !pullAsks(action) && (REPAINTS.includes(action) || Boolean(form?.closest?.('.hold-banner'))),
        // The pause banner's Resume answers with the settings' JSON, so this page loads its own before the wait ends.
        land(out, action) {
          if (REPAINTS.includes(action)) return answers.offer(out);
          settings.B.takeSettings(out);
          return load();
        },
        answered: settled,
      });
      // docs/adr/2026-11-27-2345-a-board-pulls-in-open-github-issues-no-task-names.md: Pull in issues turned on from Off
      // first counts the open issues the boards taking the default would file (GET /_hub/api/issue-backlog), asks whether
      // to pull them all or only new ones, and saves the choice with the answer as from; Cancel sends nothing.
      // HubKit.forms leaves that form to it while the default is Off.
      B.on(B.root, 'submit', async (e) => {
        const form = e.target;
        const value = e.submitter?.value;
        if (!pullAsks(form.getAttribute?.('action'))) return;
        e.preventDefault();
        if (!value || value === 'off') return;
        let from;
        try {
          const r = await fetch(`/_hub/api/issue-backlog?mode=${value}`, { headers: { accept: 'application/json' } }).catch(() => { throw new Error('nothing answered. Is the host awake?'); });
          const out = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(out.error || `the hub answered ${r.status}`);
          const { count = 0, more = false, boards = [] } = out.backlog || {};
          const n = `${count}${more ? '+' : ''}`;
          const one = count === 1 && !more;
          from = !count ? 'all' : await BoardDialogs.choose(`Pull in ${n} open issue${one ? '' : 's'}?`,
            `${n} open issue${one ? '' : 's'} on ${boards.map((r) => `/${r}`).join(', ')} ${one ? 'is' : 'are'} on no task${value === 'assigned' ? ' and assigned to you' : ''}. Pull them all in now, or only issues opened from now on?`,
            [{ value: 'all', label: `Pull all ${n}` }, { value: 'now', label: 'Only new ones' }]);
        } catch (err) { if (B.alive()) { flash = { text: `Couldn’t count the open issues: ${err.message}`, error: true }; paint(); } return; }
        if (!from || !B.alive()) return;
        await answers.save(e.submitter, '/_hub/settings/pull-issues', new URLSearchParams({ value, from }), { value, answered: settled });
      });
      // What starts, stops or removes something on the host, or asks it first, waits for the live answer.
      const NEEDS_LIVE = [
        ['[data-closed-reopen], [data-closed-delete]', 'Reopening or deleting a board'],
        ['[data-restart-hub]', 'Restarting the hub'],
        ['[data-login]:not([data-login="cancel"], [data-login="copy"])', 'Claude’s sign-in'],
        ['[data-pin-open]', 'A PIN'],
      ];
      HubKit.holdUntilLive(B, (el) => {
        if (live) return null;
        const what = pullAsks(el.closest('form')?.getAttribute('action')) ? 'Turning on Pull in issues' : NEEDS_LIVE.find(([at]) => el.closest(at))?.[1];
        return what && `${what} needs the host’s live answer first. Try again once it’s in reach.`;
      });
      const load = HubKit.live(B, {
        answers,
        signal: ctx.signal,
        streaming: ctx.streaming,
        busy: () => Boolean(root.querySelector('dialog[open]')),
        linked: (on) => { if (on) live = true; },
      });
      paint();
    }),
  };
})();
