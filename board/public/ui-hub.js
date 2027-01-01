// The rows and tiles of the hub page and settings modals (view-hub.js, view-hub-settings.js), which hub.css styles
// under .hub-view. Pure: each lays out words hub/views.mjs wrote, and title and sub are HTML.
(function () {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const TILE_PATHS = {
    github: '<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="8" r="2.5"/><path d="M6 8.5v7"/><path d="M18 10.5c0 4-6 3-11 6"/>',
    codex: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3"/><path d="M13 15h4"/>',
    linear: '<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
    slack: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    tailscale: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18"/>',
    notifications: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
    power: '<path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.8 0"/>',
    tests: '<path d="M9 3h6"/><path d="M10 3v7.5L4.5 19a1.5 1.5 0 0 0 1.3 2h12.4a1.5 1.5 0 0 0 1.3-2L14 10.5V3"/><path d="M7.5 15h9"/>',
    pause: '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>',
    coffee: '<path d="M17 8h1a4 4 0 1 1 0 8h-1"/><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"/><path d="M6 2v2"/><path d="M10 2v2"/><path d="M14 2v2"/>',
    laptop: '<rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M2 19h20"/>',
    key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
    merge: '<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M6 8.5v7"/><path d="M6 8.5a9 9 0 0 0 9.5 9.5"/>',
  };
  // color: one of colors.css's, by name. An orange tile is marked for hub.css, which darkens its glyph in dark mode.
  const tile = (key, color) => `<span class="icon sm solid${color === 'var(--color-notice)' ? ' notice' : ''}" style="--c:${color}"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${TILE_PATHS[key]}</svg></span>`;
  const CHEVRON = '<span class="chev" aria-hidden="true">›</span>';

  function row({ icon = '', title, sub = '', trail = '', attrs = '' }) {
    return `<div class="row"${attrs}>${icon}<span class="body"><span class="text"><span class="title">${title}</span>${sub ? `<span class="sub">${sub}</span>` : ''}</span>${trail}</span></div>`;
  }

  // flash: {text, error} or null, a form's answer shown above the view.
  const flash = (f) => (f ? `<div class="flash${f.error ? ' error' : ''}" role="${f.error ? 'alert' : 'status'}">${esc(f.text)}</div>` : '');

  // pause: shared/usage-gate.mjs usageGate's gate, whose banner {kind, text, until} says what to draw: the text with
  // `{until}` in this browser's clock, and Resume (manual), Stop (going) or Keep going (paused, near)
  // (docs/adr/2026-11-06-1249-the-pause-line-reads-every-headless-agents-usage.md).
  function pauseBanner(pause) {
    const banner = pause?.banner;
    if (!banner) return '';
    const going = banner.kind === 'going' || banner.kind === 'near-going';
    const until = BoardUI.usageClock(banner.until);
    const text = banner.text.replace('{until}', until);
    const icon = going ? '<path d="M3.34 19a10 10 0 1 1 17.32 0"/><path d="m12 14 4-4"/>' : '<circle cx="12" cy="12" r="9"/><path d="M10 9v6"/><path d="M14 9v6"/>';
    // Pause hub (docs/adr/2026-11-05-1849-pause-board-and-pause-hub-pause-new-work-by-hand.md): Resume ends it, which view-hub.js posts.
    if (banner.kind === 'manual') return `<div class="hold-banner ub-banner ub-paused" role="status"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icon}</svg><span>${esc(text)}</span><form method="post" action="/_hub/settings/hub-pause"><button class="btn quiet" name="pause" value="off">Resume</button></form></div>`;
    return `<div class="hold-banner ub-banner${going ? ' ub-going' : banner.kind === 'paused' ? ' ub-paused' : ''}" role="status"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icon}</svg><span>${esc(text)}</span><form method="post" action="/_hub/settings/keep-going"><button class="btn quiet" name="value" value="${going ? 'off' : 'on'}">${going ? 'Stop' : 'Keep going'}</button></form></div>`;
  }

  const ALERT = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v4"/><path d="M12 16h.01"/></svg>';
  // [A red line per hub fault tops every board](../../docs/adr/2026-12-21-1453-a-red-line-per-hub-fault-tops-every-board.md)
  // faults: hub/faults.mjs hubFaults', each drawn from the words it carries, whatever its kind. here: the route of the
  // board they are drawn on, which has no Open button for itself. A fault about its orchestrator (exit) says how to get
  // to Exit instead, while its Orchestrator panel offers it (the option exit). A line is red, or orange for a fault with
  // warn. Each line says what is wrong, for how long on a fault with a since, and holds the one tap for it; none has a
  // dismiss, since a line goes when its fault clears. A hub, or a sidebar this device stored, older than this page sends
  // faults with no words, which draw nothing.
  function faultLines(faults, { here = '', exit: offered = false } = {}) {
    return faults.filter((fault) => fault.words).map(({ route, since, warn, exit, words: { head, says, tap } }) => {
      const own = route === here;
      const button = own ? '' : `<a class="btn quiet" href="${esc(tap.href)}"${tap.out ? ' target="_blank" rel="noopener"' : ''}>${esc(tap.label)}</a>`;
      return `<div class="hold-banner ${warn ? 'warn' : 'fault'}" role="status">${ALERT}<span><b>${esc(head)}</b> · ${globalThis.BoardUI.counted('', says, since, '')}${own && exit && offered ? '. Tap the board’s name, then Orchestrator, then Exit' : ''}</span>${button}</div>`;
    }).join('');
  }

  // Health's Machine row: the gate's machine (shared/machine-gate.mjs), busy with its reason and for how long, or normal, in words only
  // (docs/adr/2026-11-06-0106-a-busy-mac-holds-new-work.md). Its button opens Host load (sidebar.js) whatever it reads.
  const machineRow = (machine) => {
    const busy = machine.state === 'busy';
    return row({ icon: tile('power', busy ? 'var(--color-notice)' : 'var(--color-success)'), title: 'Machine',
      sub: busy ? `<span class="st wait">busy</span> · ${globalThis.BoardUI.counted('', machine.reason, machine.since, '')}` : '<span class="st ok">normal</span>',
      trail: '<button type="button" class="btn quiet" data-load-sheet aria-haspopup="dialog">Host load</button>' });
  };

  // A stepper: a number in a box the owner can type any whole number from least to most in, which posts through a button
  // of its own (leaveBox), between a − and a + that each post the next multiple of step that way, stopping at least and
  // most. unit '%' reads Off at its highest.
  /** @param {string} title @param {string} action @param {number} at @param {{step?: number, least: number, most: number, unit?: string, fewer: string, more: string}} words */
  function stepper(title, action, at, { step = 1, least, most, unit = '', fewer, more }) {
    const words = stepWords(at, most, unit);
    return `<form class="segments ub-step" method="post" action="${action}" role="group" aria-label="${title}" data-step="${step}" data-least="${least}" data-most="${most}" data-unit="${unit}"><button name="value" value="${stepDown(at, step, least)}" aria-label="${fewer}"${at <= least ? ' disabled' : ''}>−</button>`
      + `<input class="ub-box${words === 'Off' ? ' off' : ''}" type="text" inputmode="numeric" enterkeyhint="done" autocomplete="off" aria-label="${title}" value="${words}">`
      + `<button name="value" value="${stepUp(at, step, most)}" aria-label="${more}"${at >= most ? ' disabled' : ''}>+</button><button name="value" data-typed hidden></button></form>`;
  }
  const stepWords = (at, most, unit) => (unit === '%' && at === most ? 'Off' : `${at}${unit}`);
  const stepDown = (at, step, least) => Math.max(least, (Math.ceil(at / step) - 1) * step);
  const stepUp = (at, step, most) => Math.min(most, (Math.floor(at / step) + 1) * step);
  // Draws at on a stepper on the page, which steps on from it. A box being typed in keeps what it holds.
  function stepTo(form, at) {
    const { step, least, most, unit } = form.dataset;
    const [fewer, more] = form.querySelectorAll('button');
    const box = form.querySelector('input');
    fewer.setAttribute('value', String(stepDown(at, Number(step), Number(least))));
    more.setAttribute('value', String(stepUp(at, Number(step), Number(most))));
    fewer.disabled = at <= Number(least);
    more.disabled = at >= Number(most);
    if (box.dataset.was !== undefined) return;
    const words = stepWords(at, Number(most), unit);
    box.value = words;
    box.classList.toggle('off', words === 'Off');
  }
  // A box's text without its stepper's unit, which may be typed or left out.
  const bare = (text, unit) => (unit && text.toLowerCase().endsWith(unit) ? text.slice(0, -unit.length).trimEnd() : text);
  // Starts typing in a stepper's box: it holds the bare number, Off's included, and data-was the one it opened on.
  function editBox(box) {
    const { most, unit } = box.closest('form').dataset;
    box.value = box.value === 'Off' ? most : bare(box.value, unit);
    box.dataset.was = box.value;
  }
  // Ends the typing: the box reads the number it opened on again, and a new one in range posts as − and + do.
  // → why the entry isn't taken, or null
  function leaveBox(box) {
    const form = box.closest('form');
    const { least, most, unit } = form.dataset;
    const { was } = box.dataset;
    const typed = bare(box.value.trim(), unit);
    delete box.dataset.was;
    stepTo(form, Number(was));
    if (typed === was) return null;
    const at = /^\d+$/.test(typed) ? Number(typed) : NaN;
    if (!(at >= Number(least) && at <= Number(most))) return `type a whole number from ${least} to ${most}`;
    if (at !== Number(was)) {
      const post = form.querySelector('[data-typed]');
      post.setAttribute('value', String(at));
      form.requestSubmit(post);
    }
    return null;
  }

  // builder: the word for who builds Codex's work, hub/views.mjs hubView's claude.builder.
  function bufferControl(pause, builder) {
    const at = pause.pause_at;
    const off = at === 100;
    return `<div class="block"><div class="ub-row"><span class="ub-label"><span class="title">Pause work at</span><span class="ub-sub">${off ? 'No buffer' : `${100 - at}% buffer`}</span></span>`
      + `${stepper('Pause work at', '/_hub/settings/pause-at', at, { step: 5, least: 1, most: 100, unit: '%', fewer: 'Pause 5% sooner', more: 'Pause 5% later' })}</div>`
      + `<p class="u-share-desc">${off ? 'Off: work keeps going until usage runs out.' : `Claude’s new work waits when either window passes this, and resumes at that window’s reset; Codex hands its work to ${builder} agents.`}</p></div>`;
  }

  // The Codex share control: codex is hub/views.mjs hubView's codex, and its form posts to /_hub/settings/codex, which
  // view-hub.js sends. While Codex isn't usable the choices are disabled, with the reason and the command to run.
  function codexShare(codex) {
    const off = !codex.usable;
    const buttons = codex.choices.map((c) => `<button type="submit" name="value" value="${esc(c.value)}" aria-pressed="${c.on}"${off ? ' disabled' : ''}>${esc(c.label)}</button>`).join('');
    return `<div class="u-share"><form class="segments${off ? ' is-disabled' : ''}" method="post" action="/_hub/settings/codex" role="group" aria-label="Codex share"${off ? ' aria-disabled="true"' : ''}>${buttons}</form>`
      + `<p class="u-share-desc">${esc(codex.description)}</p>${codex.fix ? `<p class="u-share-fix"><code>${esc(codex.fix)}</code></p>` : ''}</div>`;
  }

  // A control in Hub settings' Board defaults section, drawn as Codex share's: model is a shared/model-views.mjs view,
  // and its form posts to action, which view-hub.js sends.
  function modelControl(model, action) {
    const buttons = model.choices.map((c) => `<button type="submit" name="value" value="${esc(c.value)}" aria-pressed="${c.on}">${esc(c.label)}</button>`).join('');
    return `<div class="u-share model-control"><span class="model-label">${esc(model.label)}</span><form class="segments model-seg" method="post" action="${esc(action)}" data-model="${esc(model.name)}" role="group" aria-label="${esc(model.label)}">${buttons}</form>`
      + `<p class="u-share-desc">${esc(model.description)}</p></div>`;
  }

  // A hub-wide number, drawn as Pause work at's stepper: its form posts n, typed or a step either way, to action, which
  // view-hub.js sends. words are the stepper's, a count from 1 to 99 unless given.
  function countControl(title, n, action, desc, words = { least: 1, most: 99, fewer: 'One fewer', more: 'One more' }) {
    return `<div class="block"><div class="ub-row"><span class="ub-label"><span class="title">${title}</span></span>`
      + `${stepper(title, action, n, words)}</div>`
      + `<p class="u-share-desc">${desc}</p></div>`;
  }

  // docs/adr/2026-11-22-0130-the-auto-settings-are-hub-defaults-a-board-can-override.md
  // The Board defaults section, right under Usage: defaults is hub/views.mjs hubView's boardDefaults. Every board
  // takes its runs, a row each, which opens its sheet (runs-sheet.js); each Auto setting posts on or off, and Pull in issues its word, to
  // /_hub/settings/<its key, dashed>. The Autonomous section follows, its switches posting the same way
  // ([The Autonomous switches are one permissions seam](../../docs/adr/2026-12-12-1107-the-autonomous-switches-are-one-permissions-seam.md)).
  const autoControls = (views) => views.map((v) => modelControl(v, `/_hub/settings/${v.name.replace(/_/g, '-')}`)).join('');
  const runsRow = ({ name, label, sub }) => `<button type="button" class="row" data-runs-open="${esc(name)}" aria-haspopup="dialog"><span class="body"><span class="text"><span class="title">${esc(label)}</span><span class="sub">${esc(sub)}</span></span><span class="chev" aria-hidden="true">›</span></span></button>`;
  const boardDefaultsCard = (defaults) => '<section class="board-defaults"><h2 class="label">Board defaults</h2><div class="group">'
    + `${Object.values(defaults.runs).map(runsRow).join('')}<div class="block">${autoControls(defaults.auto)}</div></div></section>`
    + `<section class="autonomous"><h2 class="label">Autonomous</h2><div class="group"><div class="block">${autoControls(defaults.autonomous)}`
    + '<p class="u-share-desc">What boards do without your tap. Only you change these, here or in a board’s Board settings, which can override each.</p></div></div></section>';

  // docs/adr/2026-11-19-0602-one-hub-wide-build-cap-boards-take-turns.md,
  // docs/adr/2026-11-19-0800-every-hub-limit-takes-the-same-turns.md
  // The Capacity section, right below Usage: the hub's numbers every board shares, capacity being hub/views.mjs
  // hubView's capacity.
  const capacityCard = (capacity) => `<section class="capacity"><h2 class="label">Capacity</h2><div class="group">`
    + countControl('Maximum tasks in progress', capacity.tasksInProgress, '/_hub/settings/tasks-in-progress', 'Hub-wide. Each counts from its build starting until it merges. Boards take turns, one task each.')
    // [How long a session can be and still resume is a hub setting](../../docs/adr/2026-12-30-1905-how-long-a-session-can-be-and-still-resume-is-a-hub-setting.md): in thousands of tokens.
    + countControl('Resume agents up to', capacity.resumeUpTo, '/_hub/settings/resume-up-to', 'Past this, a fresh agent takes over from a handoff.',
      { step: 25, least: 50, most: 500, unit: 'k', fewer: '25k tokens fewer', more: '25k tokens more' })
    // [A big build becomes a stack of PRs after it's built](../../docs/adr/2026-12-31-2130-a-big-build-becomes-a-stack-of-prs-after-its-built.md): in lines.
    + countControl('Split PRs over', capacity.splitPRsOver, '/_hub/settings/split-prs-over', 'In lines. A bigger build is split into PRs that build on each other. Tests, generated files and moved code don’t count.',
      { step: 500, least: 500, most: 20_000, fewer: '500 lines fewer', more: '500 lines more' })
    + '</div></section>';

  // docs/adr/2026-12-04-2008-hub-settings-priority-and-the-pull-takes-the-oldest-first.md
  // The Priority section, right below Capacity: priority is hub/views.mjs hubView's priority.
  const priorityCard = (priority) => '<section class="priority"><h2 class="label">Priority</h2><div class="group">'
    + `<div class="block">${modelControl(priority.builders, '/_hub/settings/builders-normal-priority')}</div>`
    + `<div class="block">${modelControl(priority.testSuites, '/_hub/settings/tests-normal-priority')}</div>`
    + '</div></section>';

  // data is the usage reading; claude, when given, draws Claude's block even without a reading; codex, when given, draws Codex's block even without a reading: the Codex share control
  // first, then Codex's bars while share isn't Off.
  function usageCard(data, codex, pause, claude) {
    const { usageProducts, usageNames, usageClock, usageTone, usageBar, usageWords } = BoardUI;
    const products = usageProducts(data);
    if (claude && !products.includes('claude')) products.unshift('claude');
    if (codex && !products.includes('codex')) products.push('codex');
    if (!products.length) return '';
    const head = (name, tag) => `<div class="u-head"><span class="title">${name}</span>${tag ? `<span class="u-asof">${esc(tag)}</span>` : ''}</div>`;
    const asof = (r) => (!r.at ? 'no reading' : `${r.five_hour?.state === 'stale' ? 'last seen' : 'read'} ${usageClock(r.at)}`);
    const windows = (r) => [['5-hour', 'five_hour'], ['Week', 'seven_day']].map(([label, key]) =>
      `<div class="u-tone-${usageTone(r[key])}${pause?.pause_at < 100 ? ' ub-marked' : ''}"><div class="u-win"><span>${label}</span><span>${usageWords(r, key)}</span></div>${usageBar(r[key]).replace('</span>', `${pause?.pause_at < 100 ? `<span class="ub-mark" style="left:${pause.pause_at}%"></span>` : ''}</span>`)}</div>`).join('');
    const blocks = products.map((p) => {
      const r = data?.[p] || { at: null };
      if (p !== 'codex' || !codex) return `<div class="block u-block">${head(usageNames[p], asof(r))}${windows(r)}</div>`;
      const bars = codex.usable && codex.share !== 'off';
      return `<div class="block u-block">${head(usageNames.codex, codex.tag || (bars ? asof(r) : ''))}${codexShare(codex)}${bars ? `<div class="u-codex-bars">${windows(r)}</div>` : ''}</div>`;
    }).join('');
    const buffer = pause && products.includes('claude') ? bufferControl(pause, claude?.builder ?? 'Claude') : '';
    return `<section class="usage"><h2 class="label" style="margin-top:4px">Usage</h2><div class="group">${blocks}${buffer}</div></section>`;
  }

  // The Claude login row, first on the hub page (hub/claude-reauth.mjs): login is its {out, sub}, the subtitle green
  // while logged in and red while out, and Reauth, the orange action while out, opens and closes the sign-in steps
  // under it. s is the steps' state from view-hub.js: step (null, 'starting', 'steps', 'waiting', 'done', 'failed'),
  // url, the sign-in link, error, why a step failed, and restarting, whether a login made while out restarts boards.
  // No token is ever drawn: the hub never sends one.
  function loginRow(login, s) {
    const cancel = '<button type="button" class="btn quiet" data-login="cancel">Cancel</button>';
    const block = (html) => `<div class="login-step">${html}</div>`;
    const wait = (title, note) => block(`<p class="login-wait" role="status">${globalThis.BoardUI.iconText('spinner', 'orange', '')}<span><b>${title}</b><br><span class="note">${note}</span></span></p><div class="login-actions">${cancel}</div>`);
    const steps = {
      starting: () => wait('Opening sign-in…', 'Claude is making a sign-in link.'),
      steps: () => block(`<p class="login-say">1. Sign in with Anthropic</p><div class="login-actions"><a class="btn" href="${esc(s.url)}" target="_blank" rel="noopener">Open sign-in ↗</a><button type="button" class="btn quiet" data-login="copy">Copy link</button></div>`)
        + block(`<p class="login-say">2. Paste the code it gives you</p><input class="login-code" aria-label="Code from Anthropic" placeholder="Paste code" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(s.code)}"><div class="login-actions"><button type="button" class="btn" data-login="submit">Log in</button>${cancel}</div>`)
        + block('<p class="note">You can leave this page to sign in; it keeps your place.</p>'),
      waiting: () => wait('Logging in…', 'Claude is checking the code.'),
      done: () => block(`<p><span class="st ok">Logged in.</span> Claudes started from now on use this login. A running Claude keeps its own until it restarts.</p>${s.restarting ? '<p>The logged-out boards are restarting.</p>' : ''}<div class="login-actions"><button type="button" class="btn quiet" data-login="cancel">Close</button></div>`),
      failed: () => block(`<p><span class="st down">Log in failed.</span> ${esc(s.error)}</p>${login.out ? '' : '<p>Your earlier login is kept and still in use.</p>'}<div class="login-actions"><button type="button" class="btn" data-login="retry">Try again</button>${cancel}</div>`),
    };
    return `<div class="group login-row" id="claude-login">${row({
      icon: tile('key', login.out ? 'var(--color-danger)' : 'var(--color-quiet)'),
      title: 'Claude login',
      sub: `<span class="st ${login.out ? 'down' : 'ok'}">${esc(login.sub)}</span>`,
      trail: `<button type="button" class="btn${login.out ? ' act' : ' quiet'}" data-login="reauth" aria-expanded="${Boolean(s.step)}">Reauth</button>`,
    })}${s.step ? steps[s.step]() : ''}</div>`;
  }

  globalThis.HubUI = { esc, TILE_PATHS, tile, CHEVRON, row, flash, pauseBanner, faultLines, machineRow, usageCard, boardDefaultsCard, capacityCard, priorityCard, countControl, stepTo, editBox, leaveBox, loginRow };
})();
