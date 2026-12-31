// The sidebar of every site (docs/adr/2026-10-29-1639-a-sidebar-of-every-board-replaces-the-hub-home.md), drawn from the hub's
// /_hub/sidebar.json. It needs only ui-page-header.js, loaded before it, for its head, which is the page header itself,
// ui-progress-bar.js for a starting board's steps and every live status's duration, and ui-icon-text.js for every status's icon and word: the app shell runs
// it through sidebar.js, and hub/hub.mjs renders the shell's first sidebar with all four in a vm context.
// Its links are root-absolute, since every site and hub page sits beside this one on the hub. sidebar.css styles it.
(function () {
  // ui.js replaces the BoardUI global when it loads after this, so the header renderer is held here.
  const { header, progressBar, iconText, counted, withCount } = globalThis.BoardUI || {};
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const svg = (paths, size = 18) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
  const ICONS = {
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
    pulse: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
    close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    // A starting course's (hub/icons.mjs book).
    book: '<path d="M2 5h6a4 4 0 0 1 4 4v11a3 3 0 0 0-3-3H2z"/><path d="M22 5h-6a4 4 0 0 0-4 4v11a3 3 0 0 1 3-3h7z"/>',
    // A cloning board's.
    cloning: '<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 20h14"/>',
    up: '<circle cx="12" cy="12" r="9"/><path d="m8 12 4-4 4 4"/><path d="M12 16V8"/>',
  };
  const tile = (key, color) => `<span class="icon sm solid" style="--c:${color}" aria-hidden="true">${svg(ICONS[key])}</span>`;
  // A site row's status line from hub/home.mjs statusLine's data: the lane chips first, on their own line (sidebar.css .lcs),
  // then its icon and word with how long it has run (a calm page with chips has no word); a stale line is the last answer
  // kept, not a live one: flat grey with its pulse stilled and no duration.
  const siteLine = ({ status, stale, chips }, now) => {
    const lanes = chips === null ? '' : `<span class="lcs">${chips.length ? chips.map((c) => `<span class="lc lc-${esc(c.lane)}">${esc(c.text)}</span>`).join('') : '<span>nothing open</span>'}</span>`;
    const words = status?.resets ? `${status.word} · resets ${usageClock(status.resets)}` : status?.word;
    const word = !status ? '' : stale ? iconText('dot', 'grey', words) : counted(`it it-${status.colour}`, words, status.since, iconText(status.shape, 'current', ''), now);
    return `<span class="sb-status${stale ? ' stale' : ''}">${word}${lanes}</span>`;
  };
  // hub/home.mjs hubHealth's tones and the paused one of hostStates, in the colour priority (AGENTS.md).
  const HUB_COLOURS = { down: 'red', wait: 'orange', ok: 'green', paused: 'grey' };
  // Each of a board's links to the hub (hub/boards.mjs linksOf) by the name the board menu (ui-header.js) and Host load
  // give it.
  const LINK_NAMES = { github: 'GitHub polling', 'repo-fetch': 'Repo fetch', events: 'Events', slack: 'Reviewer links' };
  const usageProducts = (data) => ['claude', 'codex'].filter((p) => data?.[p]);
  const usageNames = { claude: 'Claude', codex: 'Codex' };
  function usageClock(iso) {
    const d = new Date(iso ?? '');
    if (!Number.isFinite(d.getTime())) return '—';
    const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).replace(/\s?([AP])M/i, (_, x) => `${x.toLowerCase()}m`);
    return new Date().toDateString() === d.toDateString() ? time : `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`;
  }
  // A pause's end in words: until its clock, or until you resume a Forever Pause hub
  // (docs/adr/2026-11-05-1849-pause-board-and-pause-hub-pause-new-work-by-hand.md).
  const pauseUntilWords = (end) => (end === 'forever' ? 'until you resume' : `until ${usageClock(end)}`);
  const usageTone = (w) => w?.tone ?? 'none';
  const usageBar = (w) => `<span class="u-bar" aria-hidden="true"><i style="width:${w?.state === 'stale' ? 0 : Math.max(0, Math.min(100, w?.used_percentage || 0))}%"></i></span>`;
  function usageWords(reading, key) {
    const w = reading[key];
    if (!w) return 'No reading';
    if (w.state === 'stale') return `${Math.round(w.used_percentage)}% at ${esc(usageClock(reading.at))}`;
    if (w.state === 'reset') return `Reset ${esc(usageClock(w.resets_at))}`;
    return `<span class="u-num">${Math.round(w.used_percentage)}%</span> · resets ${esc(usageClock(w.resets_at))}`;
  }
  // A product's week shows as a second bar once its tone is orange or red (hub/usage.mjs toneOf), in that colour.
  function weekBar(name, reading) {
    const tone = usageTone(reading.seven_day);
    if (tone !== 'high' && tone !== 'full') return '';
    return `<span class="u-one u-tone-${tone}"><span class="u-line"><span class="u-name">${name} week</span> ${usageWords(reading, 'seven_day')}</span>${usageBar(reading.seven_day)}</span>`;
  }
  function sidebarUsage(data) {
    const products = usageProducts(data);
    return products.length ? `<span class="sb-usage">${products.map((p) => {
      const r = data[p];
      const w = r.five_hour;
      const name = `<span class="u-name">${usageNames[p]}</span>`;
      const words = !w ? `${name} · no reading yet`
        : w.state === 'stale' ? `${name} · last seen ${esc(usageClock(r.at))}`
          : w.state === 'reset' ? `${name} · reset ${esc(usageClock(w.resets_at))}`
            : `${name} ${usageWords(r, 'five_hour')}`;
      return `<span class="u-one u-tone-${usageTone(w)}"><span class="u-line">${words}</span>${usageBar(w)}</span>${weekBar(usageNames[p], r)}`;
    }).join('')}</span>` : '';
  }
  // The utility rows, in the order they show.
  const UTILITY = [
    { href: '/_hub/', title: 'Hub', icon: tile('pulse', '#64748b') },
  ];
  const siteHref = (s) => `/${encodeURIComponent(s.route)}/`;

  // Switch mode's keys (sidebar.js; docs/adr/2026-10-30-1102-switch-mode-letters-come-from-names-in-join-order.md): each linked row the
  // sidebar draws, boards first for numbering, as {href, title, board, num, letter, at}. The first nine boards take num '1'–'9'.
  // Every row takes as letter the first a–z letter of its title not yet taken, at index `at` of the title's characters,
  // claiming in this order: boards by `created`, then pages by `created`, a site with none after those with one, then
  // the Hub rows. So a new board never takes another board's letter. A row with no letter left gets none.
  function switchKeys(data) {
    const sites = data?.sites || [];
    const site = (rank) => (s) => ({ href: siteHref(s), title: String(s.title ?? s.route), board: rank === 0, rank, joined: Date.parse(s.created) });
    const rows = [...sites.filter((s) => s.board).map(site(0)), ...sites.filter((s) => !s.board).map(site(1)),
      ...UTILITY.map((f, i) => ({ href: f.href, title: f.title, board: false, rank: 2, joined: i }))];
    rows.filter((r) => r.board).slice(0, 9).forEach((r, i) => { r.num = String(i + 1); });
    const when = (r) => (Number.isFinite(r.joined) ? r.joined : Infinity);
    const taken = new Set();
    for (const r of [...rows].sort((a, b) => a.rank - b.rank || when(a) - when(b))) {
      const chars = [...r.title];
      const at = chars.findIndex((c) => /^[a-z]$/.test(c.toLowerCase()) && !taken.has(c.toLowerCase()));
      if (at < 0) continue;
      r.letter = chars[at].toLowerCase();
      r.at = at;
      taken.add(r.letter);
    }
    return rows.map(({ href, title, board, num, letter, at }) => ({ href, title, board, num, letter, at }));
  }

  // key: the row's switchKeys entry while switch mode shows, else undefined. The tile carries a board's number, or any
  // other row's letter, and the title marks its letter; sidebar.css shows them in place of the glyph under .ks-on.
  function row({ href, icon, title, sub = '', extra = '', ctx = '', on = false, cls = '', key, attrs = '' }) {
    const shown = key && (key.board ? key.num : key.letter);
    const tileHtml = shown ? icon.replace(/<\/span>$/, `<span class="ks-key">${esc(shown)}</span></span>`) : icon;
    const chars = [...title];
    const titleHtml = key?.letter ? `${esc(chars.slice(0, key.at).join(''))}<span class="ks-u">${esc(chars[key.at])}</span>${esc(chars.slice(key.at + 1).join(''))}` : esc(title);
    return `<a class="sb-row${on ? ' on' : ''}${cls ? ` ${cls}` : ''}" href="${esc(href)}"${attrs}${on ? ' aria-current="page"' : ''}>${tileHtml}`
      + `<span class="sb-text">${ctx ? `<span class="sb-head"><span class="sb-title">${titleHtml}</span>${ctx}</span>` : `<span class="sb-title">${titleHtml}</span>`}${sub ? `<span class="sb-sub">${sub}</span>` : ''}${extra}</span></a>`;
  }

  // Action needed on every site but `here`: the count in the label of the logo that opens the drawer.
  function othersWaiting(data, here) {
    return (data?.sites || []).reduce((n, s) => n + (s.route === here ? 0 : Number(s.count) || 0), 0);
  }

  function repoLabel(repo, home) {
    if (!home) return repo;
    return repo === home ? '~' : repo.startsWith(`${home}/`) ? `~${repo.slice(home.length)}` : repo;
  }

  // The shortcuts sheet's rows (sidebar.js opens it on h h), grouped by where each key works. A new shortcut is added
  // here; the code that answers its key lives with the view it acts on.
  const SHORTCUTS = [
    { group: 'Anywhere', rows: [
      { keys: ['s', 's'], what: 'Switch boards and pages', sub: 'Then the key on a row' },
      { keys: ['h', 'h'], what: 'This help' },
      { keys: ['Esc'], what: 'Close', sub: 'The help, a sheet, the drawer or switch mode' },
    ] },
    { group: 'On a board', rows: [{ keys: ['n', 'n'], what: 'New task' }, { keys: ['f', 'f'], what: 'Search tasks', sub: 'Or /' }] },
    { group: 'Writing', rows: [
      { keys: ['↵'], what: 'Send', sub: 'In a question, that one alone' },
      // A server's render runs this file without ui.js, so its keys are read only as the sheet draws.
      { get keys() { return globalThis.BoardUI.SEND_ALL_KEYS; }, what: 'Send all answers', sub: 'In the questions sheet' },
      { keys: ['⇧', '↵'], what: 'New line' },
    ] },
  ];
  // The shortcuts sheet's content, inside its <dialog aria-labelledby="shortcutsTitle">.
  function shortcuts() {
    const keycaps = (keys) => `<span class="sc-keys">${keys.map((k) => `<kbd class="sc-key">${esc(k)}</kbd>`).join('')}</span>`;
    const rowHtml = (r) => `<div class="sc-row"><span class="sc-what">${esc(r.what)}${r.sub ? `<span class="sc-sub">${esc(r.sub)}</span>` : ''}</span>${keycaps(r.keys)}</div>`;
    return `<div class="sheet-body">${globalThis.BoardUI.sheetHead({ id: 'shortcutsTitle', title: 'Keyboard shortcuts', close: 'data-shortcuts-close' })}`
      + SHORTCUTS.map((g) => `<section class="sc-group" aria-label="${esc(g.group)}"><h3>${esc(g.group)}</h3>${g.rows.map(rowHtml).join('')}</section>`).join('')
      + '<p class="sc-foot">Press h twice anywhere to open this. Esc to close.</p></div>';
  }

  const ticketsLabel = (t) => (t.source === 'github' ? `GitHub issues${t.account ? ` · ${t.account}` : ''}` : t.source === 'linear' ? `Linear · ${t.team}` : 'None');
  // A board's context window: the percent of the model's whole window its owner session last used, at the row's top right
  // in the hub's tone (ctx.tone), dimmed once the reading is older than ten minutes by this device's clock (an age). Its
  // tooltip adds how far the session is to auto-compact (ctx.percent), and that age.
  const CTX_STALE_MIN = 10;
  function contextWords(ctx) {
    if (ctx?.window == null) return '';
    const words = `${Math.round(ctx.window)}% ctx`;
    const title = `${words}, ${Math.round(ctx.percent)}% to compact`;
    const age = staleAge(ctx);
    const tone = ctx.tone ? ` ${ctx.tone}` : '';
    return `<span class="sb-ctx${tone}${age && ' stale'}" title="${title}${age && `, read ${age} ago`}">${words}</span>`;
  }
  // How old a reading past CTX_STALE_MIN is, '' for a newer one.
  function staleAge({ at }) {
    const minutes = Math.floor((Date.now() - Date.parse(at)) / 60_000);
    if (!(minutes >= CTX_STALE_MIN)) return '';
    return minutes < 60 ? `${minutes} min` : minutes < 1440 ? `${Math.floor(minutes / 60)} h` : `${Math.floor(minutes / 1440)} d`;
  }
  // The same reading as the board menu's Orchestrator panel says it (ui-header.js joinSheet), '' with none.
  function contextLine(ctx) {
    if (ctx?.window == null) return '';
    const age = staleAge(ctx);
    return `<p class="orch-ctx${ctx.tone ? ` ${ctx.tone}` : ''}${age && ' stale'}">Context window ${Math.round(ctx.window)}% used${age && `, read ${age} ago`}</p>`;
  }
  function askedWhen(iso, now) {
    const minutes = Math.floor((now - Date.parse(iso)) / 60_000);
    return minutes < 1 ? 'just now' : minutes < 60 ? `${minutes} min ago` : usageClock(iso);
  }
  // The sheet a failed start's row opens (sidebar.js), inside its <dialog aria-labelledby="failedStartTitle">: the error,
  // what the start used and when it was asked, then Dismiss and Retry. s: a /_hub/sidebar.json starting entry. Only a
  // New board's clone records a branch, and only that clone can run again, so a row without one has no Retry.
  function failedStart(s, { home, now = Date.now() } = {}) {
    const fact = (name, value) => (value ? `<dt>${name}</dt><dd>${value}</dd>` : '');
    return `<div class="sheet-body">${globalThis.BoardUI.sheetHead({ id: 'failedStartTitle', title: `${esc(s.title)} failed to start`, close: 'data-failed-close' })}`
      + `<p class="fs-error">${esc(s.error || (s.course ? "Its session didn't answer within 45 minutes." : "Its clone didn't finish within 15 minutes."))}</p>`
      + `<dl class="fs-facts">${fact('Repo', s.repo && esc(repoLabel(s.repo, home)))}${fact('Branch', s.branch && `<code>${esc(s.branch)}</code>`)}`
      + `${fact('External tickets', s.tickets && esc(ticketsLabel(s.tickets)))}${fact('Asked', s.askedAt && esc(askedWhen(s.askedAt, now)))}</dl>`
      + '<p class="fs-refused" role="alert" hidden></p>'
      + `<div class="sheet-actions fs-actions"><button type="button" data-failed-dismiss>Dismiss</button>${s.branch ? '<button type="button" class="primary" data-failed-retry>Retry</button>' : ''}</div></div>`;
  }

  // Host load (docs/adr/2026-11-13-0026-the-busy-hub-row-opens-whats-loading-the-host.md,
  // docs/adr/2026-11-16-1915-the-hub-status-opens-the-load-sheet-at-any-load-collapsed.md), the sheet the Hub row's
  // status words open, in the shape of /_hub/machine.json (hub/machine-load.mjs machineLoad), or null with no reading yet:
  // the load now and its average and line over the window (docs/adr/2026-12-02-0436-one-press-and-hold-module.md) against
  // the cores, then each group folded to its count and total CPU, each orphan with its pid and a Stop held to run
  // (dialogs.js hold). groups is undefined until the processes are read, since a kept reading (load-copy.js) has none.
  // open: the keys of the groups shown open, none as the sheet opens. hours: the window the owner tapped to, one of
  // LOAD_WINDOWS, drawn as the longest the samples reach when they reach less. past: the reading isn't of now, so the
  // sheet says its time, the lines end there and nothing counts on
  // ([Host load comes with each minute's reading](../../docs/adr/2026-12-30-2240-host-load-comes-with-each-minutes-reading.md)).
  // offline: the host is out of reach, so the processes wait. error: why the hub's answer held none.
  const tenth = (n) => Math.round(n * 10) / 10;
  const HOUR = 3600_000;
  const LOAD_WINDOWS = [1, 3, 6, 12, 24];
  // The line's points across its width, each the average of the samples in its slice of the window.
  const LINE_POINTS = 60;
  // The windows the samples reach, shortest first: each one they fill, then the first they don't. The hub keeps a
  // sample a minute, so a window the samples start within a minute of counts as full.
  function loadWindows(samples, now) {
    const span = samples.length ? now - Date.parse(samples[0].at) : 0;
    const short = LOAD_WINDOWS.findIndex((h) => span < h * HOUR - 60_000);
    return short < 0 ? LOAD_WINDOWS : LOAD_WINDOWS.slice(0, short + 1);
  }
  // values: [{at, value}] in the window; mark: the dashed line (the cores, the total memory), which the line's top
  // stays over.
  function loadLine(values, { mark, hours, now }) {
    const h = 36;
    const slice = (hours * HOUR) / LINE_POINTS;
    const slices = new Map();
    for (const s of values) {
      // A sample stamped after now, as a page clock behind the hub's reads it, is now's.
      const i = LINE_POINTS - 1 - Math.max(0, Math.floor((now - Date.parse(s.at)) / slice));
      slices.set(i, [...(slices.get(i) || []), s.value]);
    }
    const points = [...slices].sort((a, b) => a[0] - b[0]).map(([i, each]) => [i, each.reduce((n, v) => n + v, 0) / each.length]);
    const top = Math.max(mark, ...points.map(([, value]) => value)) * 1.1;
    const y = (n) => tenth(h - (n / top) * h);
    const x = (i) => tenth((i * 120) / (LINE_POINTS - 1));
    return `<svg class="ls-spark" viewBox="0 0 120 ${h}" preserveAspectRatio="none" aria-hidden="true">`
      + `<line x1="0" x2="120" y1="${y(mark)}" y2="${y(mark)}" stroke="var(--line)" stroke-dasharray="3 3"/>`
      + `<polyline fill="none" stroke-width="2" vector-effect="non-scaling-stroke" points="${points.map(([i, value]) => `${x(i)},${y(value)}`).join(' ')}"/></svg>`;
  }
  // A row's values over the window: their average, their line, and the axis whose left label is the window, a tap to the next.
  function loadWindow(values, { what, mark, shown, next, now, past }) {
    if (!values.length) return '<div><span>No samples yet</span></div>';
    const average = values.reduce((n, v) => n + v.value, 0) / values.length;
    return `<div><b class="ls-avg">${tenth(average)}</b><span> average</span></div><div class="ls-sparkbox">${loadLine(values, { mark, hours: shown, now })}`
      + `<span class="ls-axis"><button type="button" class="ls-window" data-window="${next}" aria-label="${what} over the last ${shown}hr; tap for the next window">${shown}hr ${past ? 'before' : 'ago'}</button><i>${past ? esc(usageClock(new Date(now).toISOString())) : 'now'}</i></span></div>`;
  }
  const GB = 1024 ** 3;
  // The words under the memory graph: why memory holds the host busy, else its pressure (macOS) or its stalls (Linux).
  const memoryWhy = (m) => m.reason || (m.pressure ? `memory pressure ${m.pressure}` : m.stall == null ? null : `memory stalls ${m.stall}%`);
  // The sheet's top, which the open sheet redraws alone on its tick and on a window tap (sidebar.js): the CPU row, then
  // memory used of total when the hub read it (docs/adr/2026-12-04-1200-host-load-shows-memory-used-of-total-under-cpu.md),
  // both over the window CPU's samples reach, each orange only for its own cause (data.busy load | memory | both).
  /** @param {any} data @param {{hours?: number, now?: number, past?: boolean}} [options] */
  const loadTop = (data, { hours = 1, now: clock = Date.now(), past = false } = {}) => {
    if (!data) return '<div class="ls-top"></div>';
    const now = past ? Date.parse(data.at) : clock;
    const reach = loadWindows(data.samples, now);
    const shown = Math.min(hours, reach.at(-1));
    const over = { shown, next: reach[(reach.indexOf(shown) + 1) % reach.length], now, past };
    const samples = data.samples.filter((s) => now - Date.parse(s.at) < shown * HOUR);
    const held = (cause) => (data.busy === cause || data.busy === 'both' ? ' ls-busy' : '');
    const cpu = `<div class="ls-load${held('load')}"><div><b>${tenth(data.load)}</b><span> ${past ? 'on' : 'now,'} ${data.cores} cores</span></div>`
      + `${loadWindow(samples.map((s) => ({ at: s.at, value: s.load })), { ...over, what: 'Load', mark: data.cores })}</div>`;
    const m = data.memory;
    const why = m && memoryWhy(m);
    const memory = !m ? '' : `<div class="ls-load${held('memory')} ls-mem"><div><b>${tenth(m.used / GB)}</b><span> GB of ${Math.round(m.total / GB)} GB</span></div>`
      + loadWindow(samples.filter((s) => s.used != null).map((s) => ({ at: s.at, value: s.used / GB })), { ...over, what: 'Memory used', mark: m.total / GB })
      + `${why ? `<p class="ls-why">${esc(why)}</p>` : ''}</div>`;
    return `<div class="ls-top">${past ? `<p class="ls-asof">As of ${esc(usageClock(data.at))}</p>` : ''}${cpu}${memory}</div>`;
  };
  // What holds of the host, in the order the Hub row reads it
  // ([The Hub row is one word, and Host load says the rest](../../docs/adr/2026-12-30-1812-the-hub-row-is-one-word-and-host-load-says-the-rest.md)):
  // the row takes the first one's tone and word, and Host load draws each one's words. data: /_hub/sidebar.json.
  function hostStates(data) {
    const { hub, pause, sites = [] } = data ?? {};
    const machine = pause?.machine;
    const down = sites.filter((s) => s.state === 'down').map((s) => s.title).join(', ');
    // A kept copy from before the hub sent the links has none.
    const failing = (hub?.failing ?? []).map((f) => `${f.site} (${LINK_NAMES[f.link]})`).join(', ');
    return [
      hub?.tone === 'down' && { tone: 'down', word: 'down', words: `down: ${down}` },
      failing && { tone: 'wait', word: 'degraded', words: `degraded: ${failing}` },
      machine?.state === 'busy' && { tone: 'wait', word: 'busy', words: `busy: ${machine.reason}`, since: machine.since },
      pause?.paused && { tone: 'paused', word: 'paused', words: `paused ${pauseUntilWords(pause.resets_at)}` },
    ].filter(Boolean);
  }
  // The lines under Host load's title that say what the Hub row's one word leaves out, one for each state that holds and
  // none while healthy. They draw from the sidebar's data, so they show before the load is read. Of a past reading, whose
  // time now is, they keep the count they had then.
  const loadStatus = (data, now = Date.now(), past = false) => hostStates(data)
    .map((s) => `<p>${counted(`it it-${HUB_COLOURS[s.tone]}`, past ? withCount(s.words, s.since, now) : s.words, past ? null : s.since, iconText('dot', 'current', ''), now)}</p>`).join('');
  // The sheet's processes, in a place of their own below the top, so the top stays put as they come.
  /** @param {any} data @param {{open?: Set<string>, now?: number, offline?: boolean, error?: string | null}} [options] */
  function loadList(data, { open = new Set(), now = Date.now(), offline = false, error = null } = {}) {
    if (offline) return `<p class="ls-note" role="status">${data ? 'The process list' : 'Host load'} will show once you’re back online.</p>`;
    if (error) return `<p class="ls-note" role="status">Couldn't read the host: ${esc(error)}</p>`;
    if (data?.groups === undefined) return '<p class="ls-note" role="status">Reading the host…</p>';
    const row = (r, orphan) => `<div class="ls-item"><div class="ls-row"><span class="ls-txt"><span class="ls-cmd">${esc(r.cmd)}</span><span class="ls-facts">${counted('', [r.owner, orphan && `pid ${r.pid}`].filter(Boolean).join(' · '), r.startedAt, '', now)}</span></span>`
      + `<span class="ls-cpu${r.cpu >= 100 ? ' hot' : ''}">${Math.round(r.cpu)}%</span>`
      + (orphan ? `<button type="button" class="ls-stop" data-stop="${r.pid}" aria-label="Hold to stop ${esc(r.cmd)} (pid ${r.pid})"><span class="hold-fill" aria-hidden="true"></span><span>Stop</span></button></div><p class="ls-refused" role="alert" hidden></p>` : '</div>')
      + '</div>';
    return data.groups === null ? '<p class="ls-note">ps gave no answer in time, as happens on a busy host. Try again in a moment.</p>'
      : !data.groups.length ? '<p class="ls-note">Nothing is loading the host.</p>'
      : `<div class="ls-groups">${data.groups.map((g) => {
        const shown = open.has(g.key);
        const total = Math.round(g.rows.reduce((n, r) => n + r.cpu, 0));
        return `<div class="ls-group"><button type="button" class="ls-fold" data-fold="${esc(g.key)}" aria-expanded="${shown}"><span class="ls-chev" aria-hidden="true">›</span><span class="ls-name">${esc(g.title)}</span><span class="ls-sum">${g.rows.length} · ${total}%</span></button>`
          + `<div class="ls-inner"${shown ? '' : ' hidden'}>${g.rows.map((r) => row(r, g.key === 'orphan')).join('')}</div></div>`;
      }).join('')}</div>`;
  }
  /** @param {any} data @param {{sidebarData?: any, open?: Set<string>, now?: number, hours?: number, past?: boolean, offline?: boolean}} [options] */
  function loadSheet(data, { sidebarData, open, now = Date.now(), hours = 1, past = false, offline = false } = {}) {
    return `<div class="sheet-body">${globalThis.BoardUI.sheetHead({ id: 'loadSheetTitle', title: 'Host load', close: 'data-load-close' })}`
      + `<div class="ls-status">${loadStatus(sidebarData, past ? Date.parse(data.at) : now, past)}</div>${loadTop(data, { hours, now, past })}`
      + `<div class="ls-list">${loadList(data, { open, now, offline })}</div></div>`;
  }

  // A New board is its clone (docs/adr/2026-12-08-0200-new-board-is-the-clone-and-the-board-opens-after-it.md): its
  // starting row's step is always cloning, since s.stepAt, its bar one section filled to git's percent. A course
  // (s.course) clones its source repo or writes lesson 1 (step starting).
  // The lower row: cloning with its percent, or a course's last session activity (else writing lesson 1), and how long its
  // step has run; a course's stalled session by how long it has been quiet instead
  // (docs/adr/2026-11-16-2300-a-starting-board-shows-its-sessions-liveness-activity-and-prompt.md).
  function startCaption(s, now) {
    const caption = (words, since) => (s.course ? counted(`it it-${s.stalled ? 'grey' : 'orange'}`, words, since, iconText('dot', 'current', ''), now) : counted('', words, since, '', now));
    if (s.stalled) return caption('stalled', s.quietSince);
    return caption(s.step === 'cloning' ? `cloning (${s.percent || 0}%)` : s.activity || 'writing lesson 1', s.stepAt);
  }
  // A cloning board's bar: one section, filled to its percent.
  function startSteps(s) {
    const percent = s.percent || 0;
    return `<span class="sb-steps">${progressBar({ count: 1, done: 0, percent, label: `cloning, ${percent}%` })}</span>`;
  }

  // The update row, the sidebar's one banner, only while the app's code is old: the version the hub now runs, as the Hub page's footer writes it (v0.5.1), or New version
  // when no version is known (a clone whose commit moved but not its version). update: the app's reload, null | 'ready' | 'reloading'. Nothing
  // else draws a row: the hub pulls a new version and restarts itself, and a pull or restart that fails shows nothing
  // (docs/adr/2026-11-06-0800-the-update-row-shows-only-new-version-and-reload.md). A reload waits (ui.js BUSY): the pill keeps
  // its blue with a spinner in place of its word.
  function updateRow(update, version = null) {
    if (!update) return '';
    return `<button type="button" class="sb-row sb-update-row" data-app-reload${update === 'reloading' ? globalThis.BoardUI.BUSY : ''}>${tile('up', 'var(--accent)')}`
      + `<span class="sb-text"><span class="sb-title">${version ? `v${esc(version)}` : 'New version'}</span></span><span class="sb-go">Reload</span></button>`;
  }

  // [The logo's arrows show the state](../../docs/adr/2026-12-26-0700-the-logos-arrows-show-the-state.md)
  // The states a logo's arrows show, highest first, each in words for its label and hover.
  const STATE_WORDS = { busy: 'the host is busy', paused: 'paused', working: 'working', thinking: 'thinking', idle: 'idle' };
  const STATES = ['fault', ...Object.keys(STATE_WORDS)];
  // What a logo's arrows show, {state, words}: the state of the board here names, else the highest of every board on the
  // host, as on a page that is no board's. offline, that this page can't reach the host, only the page knows, and it is a
  // fault on both. null before any data has come.
  const logoState = (data, { here = null, offline = false } = {}) => {
    if (offline) return { state: 'fault', words: "can't reach the host" };
    if (!data) return null;
    const boards = (data.sites || []).filter((s) => s.board);
    const own = boards.find((s) => s.route === here);
    const seen = own ? [own] : boards;
    const state = !own && data.hub?.tone === 'down' ? 'fault' : STATES.find((name) => seen.some((s) => s.doing === name)) ?? 'idle';
    if (state !== 'fault') return { state, words: STATE_WORDS[state] };
    const down = seen.every((s) => s.doing !== 'fault' || s.state === 'down');
    return { state, words: down ? (own ? "the board's server is down" : 'a site is down') : `Claude not listening${own ? '' : ' on a board'}` };
  };

  // data: /_hub/sidebar.json. here: a site's route or a hub page's path without its leading slash. device: this device's push
  // subscription as sidebar.js finds it, 'on' | 'off' | 'blocked' | 'install' (iOS outside the Home Screen app), or
  // null while unknown or unsupported. switching: switch mode shows, each row with its key and the hint on the Boards label.
  // update: null | 'ready' | 'reloading'. now: the time every live status counts to. A repaint draws sidebarBody alone, so
  // the head's logo stays and its arrows fade and beat on through it.
  function sidebar(data, options) {
    const close = `<div class="nav"><button type="button" class="sb-close" data-sidebar-close aria-label="Close boards">${svg(ICONS.close, 20)}</button></div>`;
    return header({ lead: 'logo', title: 'Kickflip', level: 2, controls: false, trail: close,
      leadAttrs: { 'aria-label': 'Hide boards', title: 'Hide boards', 'data-sidebar-close': '' } })
      + `<div class="sb-body">${sidebarBody(data, options)}</div>`;
  }
  function sidebarBody(data, { here = '', device = null, switching = false, update = null, now = Date.now() } = {}) {
    const sites = data?.sites || [];
    const keys = switching ? new Map(switchKeys(data).map((k) => [k.href, k])) : null;
    // A course being resumed whose tap the hub doesn't have yet (sidebar.js resumeCourse, changes.js of), red with the ✕
    // that takes it back once a try has failed.
    const resumeLine = ({ state, since }, s) => (state === 'sending' ? siteLine({ stale: false, chips: null, status: { shape: 'dot', colour: 'orange', word: 'starting', since } }, now)
      : `<span class="sb-status">${iconText('pulse', 'red', 'retrying…')}<button type="button" class="ghost send-x" data-resume-back="${esc(s.route)}" aria-label="Don’t resume ${esc(s.title)}" title="Dismiss, it stays asleep">${globalThis.BoardUI.DISMISS}</button></span>`);
    const siteRow = (s) => row({ href: siteHref(s), icon: s.icon, title: s.title, sub: s.resuming ? resumeLine(s.resuming, s) : s.sub ? siteLine(s.sub, now) : '', ctx: contextWords(s.ctx), on: s.route === here, key: keys?.get(siteHref(s)),
      // A course whose session is down asks before it opens (sidebar.js resumeCourse).
      attrs: !s.board && s.listen === 'asleep' && !s.resuming ? ` data-resume-course="${esc(s.route)}" data-title="${esc(s.title)}"` : '' });
    const boards = sites.filter((s) => s.board);
    const pages = sites.filter((s) => !s.board);
    const plus = `<span class="icon sb-plus" aria-hidden="true">${svg(ICONS.plus, 20)}</span>`;
    // A New board's starting row is its clone alone: its title, never a link, and its one-section bar; once the clone
    // ends the hub draws it as a site row. A course's starting row (s.course; hub/new-course.mjs) ends the Pages group:
    // its book, orange while /teach writes lesson 1, with no bar, and on a failure reads /teach failed.
    const failedRow = (s) => `<button type="button" class="sb-row sb-starting sb-failed" data-starting="${esc(s.route)}" data-failed-start="${esc(s.route)}" aria-haspopup="dialog">${plus}`
      + `<span class="sb-text"><span class="sb-title">${esc(s.title)}</span><span class="sb-sub">${s.course ? '/teach failed' : 'failed to start'}</span></span></button>`;
    const courses = (data?.starting || []).filter((s) => s.course).map((s) => (s.failed ? failedRow(s)
      : `<div class="sb-row sb-starting sb-course" data-starting="${esc(s.route)}"><span class="icon sb-plus sb-start-icon" aria-hidden="true">${svg(ICONS.book, 20)}</span>`
        + `<span class="sb-text"><span class="sb-title">${esc(s.title)}</span><span class="sb-sub sb-step${s.stalled ? ' sb-stalled' : ''}">${startCaption(s, now)}</span></span></div>`)).join('');
    const pending = (data?.starting || []).filter((s) => !s.course).map((s) => (s.failed
      ? failedRow(s)
      : `<div class="sb-row sb-starting" data-starting="${esc(s.route)}"><span class="icon sb-plus sb-start-icon" aria-hidden="true">${svg(ICONS.cloning, 20)}</span>`
        + `<span class="sb-text"><span class="sb-title">${esc(s.title)}</span>${startSteps(s)}<span class="sb-sub sb-step">${startCaption(s, now)}</span></span></div>`)).join('');
    const newBoard = `<button type="button" class="sb-row sb-new" data-new-board aria-haspopup="dialog">${plus}<span class="sb-text"><span class="sb-title">New</span></span></button>`;
    const turnOn = device === 'off' ? row({ href: '/_hub/#devices', icon: tile('bell', 'var(--accent)'), title: 'Turn on notifications', sub: 'Off on this device', cls: 'sb-turnon' })
      : device === 'install' ? row({ href: '/_hub/#devices', icon: tile('bell', 'var(--accent)'), title: 'Add Claude to your Home Screen', sub: 'Notifications come only to the Home Screen app', cls: 'sb-turnon' })
      : '';
    const usage = sidebarUsage(data?.usage);
    // A busy or paused host shows here only on the Hub row, never on a board's
    // (docs/adr/2026-11-06-1305-a-busy-host-shows-only-on-the-hub-row-and-the-logo-dot.md). With nothing holding, the row
    // reads the hub's healthy.
    const hub = hostStates(data)[0] ?? data?.hub;
    const n = data?.notifications || {};
    const lower = (text) => String(text || '').replace(/^\w/, (c) => c.toLowerCase());
    // Notifications that can't reach the owner need them now: red (AGENTS.md).
    const notify = device === 'blocked' ? iconText('dot', 'red', 'Notifications blocked on this device')
      : n.state === 'off' ? iconText('dot', 'red', `Notifications ${lower(n.text || 'Off')}`) : '';
    const subs = {
      // The status word, whatever it says, is a button that opens host load (loadSheet; sidebar.js), as the footer's version is a
      // button beside its link; a tap on the rest of the row opens the hub page.
      '/_hub/': (hub ? `<span class="sb-status"><button type="button" class="sb-load" data-load-sheet aria-label="${esc(hub.word)}, host load" aria-haspopup="dialog">${iconText('dot', HUB_COLOURS[hub.tone], hub.word)}</button></span>` : '')
        + (notify ? `<span class="sb-status">${notify}</span>` : ''),
    };
    const selected = here.startsWith('_hub') ? '/_hub' : `/${here.replace(/\/$/, '')}`;
    const hint = switching ? '<span class="ks-label-hint" role="status">– press a key to switch<i class="ks-bar"></i></span>' : '';
    const boardsLabel = `<div class="sb-label ks-label"><span class="ks-label-text">Boards</span>${hint}</div>`;
    // The update strip is beside the list, not in it, so it stays while the list scrolls under it.
    return `<div class="sb-update" role="status">${updateRow(update)}</div>`
      + `<div class="sb-scroll"><section class="sb-utility" aria-label="Hub"><div class="sb-group">`
      + UTILITY.map((f) => row({ ...f, on: f.href.replace(/\/$/, '') === selected, sub: subs[f.href], ...(f.href === '/_hub/' && usage ? { extra: usage, cls: 'sb-hub-usage' } : {}), key: keys?.get(f.href) })).join('')
      + `</div>${turnOn}</section>`
      + (pages.length || courses ? `<section class="sb-pages" aria-label="Pages"><div class="sb-label">Pages</div><div class="sb-group">${pages.map(siteRow).join('')}${courses}</div></section>` : '')
      + `<section class="sb-boards" aria-label="Boards">${boardsLabel}`
      + `<div class="sb-group">${boards.map(siteRow).join('')}${pending}${newBoard}</div></section></div>`;
  }

  Object.assign(globalThis.BoardUI ||= {}, { sidebar, sidebarBody, contextLine, failedStart, loadSheet, loadStatus, LINK_NAMES, loadTop, loadList,loadWindows, startCaption, updateRow, othersWaiting, switchKeys, shortcuts, repoLabel, usageProducts, usageNames, usageClock, pauseUntilWords, usageTone, usageBar, usageWords, logoState });
})();
