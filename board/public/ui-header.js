// The board header's time and the In Review header's GitHub line, with when a refresh asks for a check. Needs ui.js.
(function () {
  const { since, esc } = globalThis.BoardUI;
  // The header's short time beside refresh: `at` is when the host last answered the page (app-header.js landed). It reads that age;
  // the board's other states only move its title; the logo's dot carries the state, and the span takes `late` past a
  // minute old, which style.css turns orange with the arrow (docs/adr/2026-11-12-1000-the-logo-dot-carries-the-hub-state.md). watcher is
  // /api/board's checks.watcher (docs/adr/2026-10-29-1639-the-board-shows-github-checks-and-watcher-health.md).
  // link is 'online', 'offline' (the last board load failed) or 'reconnecting' (a refresh tap is retrying it, and the icon spins).
  const statusLine = (at, { link = 'online', watcher, pause } = {}) => {
    const paused = Boolean(pause?.paused);
    const reason = link === 'offline' ? "Offline: can't reach the host"
      : watcher === 'stopped' ? 'Claude not listening'
      : paused ? `Paused ${BoardUI.pauseUntilWords(pause.resets_at)}`
      : link === 'reconnecting' ? 'Reconnecting…'
      : watcher === 'starting' ? 'Starting: the hub is starting its orchestrator'
      : watcher === 'asleep' ? 'Asleep: the hub starts its orchestrator when something waits on it' : '';
    if (!at && !reason) return '';
    const title = [reason, at && `Updated ${since(at)}: the host last answered`].filter(Boolean).join('. ');
    const late = at && Date.now() - Date.parse(at) > 60000;
    return `<span class="fresh${late ? ' late' : ''}" title="${esc(title)}">${at ? shortSince(at) : ''}</span>`;
  };
  // The page has heard nothing from the host for this long: every live count greys out (style.css .quiet) until an answer comes.
  const QUIET_AFTER = 5 * 60000;
  const quiet = (at, now = Date.now()) => Boolean(at) && now - Date.parse(at) > QUIET_AFTER;
  const shortSince = (iso) => {
    const s = (Date.now() - Date.parse(iso)) / 1000;
    return s < 60 ? 'now' : s < 3600 ? Math.round(s / 60) + ' min' : s < 86400 ? Math.round(s / 3600) + ' h' : Math.round(s / 86400) + ' d';
  };
  // GitHub's logo guidelines forbid altering the mark, so it stays filled rather than a line icon (docs/adr/2026-10-29-1639-icons-are-sf-symbol-style-line-icons.md).
  // The path alone, on a 16 by 16 box, also marks the External tickets picker's GitHub row (tickets-control.js).
  const GITHUB_PATH = '<path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8z"/>';
  const GITHUB_MARK = `<svg class="gh-mark" width="13" height="13" viewBox="0 0 16 16" fill="currentColor" role="img" aria-label="GitHub"><title>GitHub</title>${GITHUB_PATH}</svg>`;
  // The GitHub mark opens the Hub links sheet, with a red dot while any link is broken past its grace period
  // (docs/adr/2026-10-29-1639-hub-links-turn-red-only-after-a-grace-period.md). links is /api/board's (hub/boards.mjs linksOf), null
  // when the hub doesn't list this board. A link without state, from a board server still running older code, reads from ok.
  const linkState = (l) => l.state || (l.ok ? 'ok' : 'broken');
  const brokenLinks = (links) => (links || []).filter((l) => linkState(l) === 'broken');
  const linksMark = (links, mark = GITHUB_MARK) => {
    const broken = brokenLinks(links).length;
    const label = `Hub links${broken ? `: ${broken} not working` : ''}`;
    return `<button class="ghost gh-links" type="button" data-hub-links aria-haspopup="dialog" aria-label="${label}" title="${label}">${mark}${broken ? '<span class="links-dot" aria-hidden="true"></span>' : ''}</button>`;
  };
  // A board on a plain git remote has no GitHub checks, so the In Review header names its repo, host/path, instead
  // (docs/adr/2026-11-02-1850-a-board-can-work-on-any-git-remote.md).
  const REMOTE_MARK = '<svg class="gh-mark" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="8" r="2.5"/><path d="M6 8.5v7"/><path d="M18 10.5c0 4-6 3-11 6"/></svg>';
  const remoteLine = (remote, { links = null } = {}) => `<span class="github remote" title="This board’s repo">${linksMark(links, REMOTE_MARK)} <span class="remote-name">${esc(remote.name)}</span></span>`;
  // The In Review header's right end; checks.requested says whether a check-github request is waiting.
  const githubLine = (checks, { links = null } = {}) => {
    const mark = linksMark(links);
    if (pendingCheck(checks)) return `<span class="github">${mark} Checking…</span>`;
    if (!checks?.at) return `<span class="github idle" title="GitHub not checked yet">${mark} not checked</span>`;
    const title = `GitHub checked ${since(checks.at)}${checks.idle ? '; no task shows an open PR' : checks.late ? '; checks are late' : ''}`;
    const note = checks.late && !checks.idle ? ' · checks are late' : '';
    return `<span class="github${checks.late && !checks.idle ? ' late' : ''}${checks.idle ? ' idle' : ''}" title="${title}">${mark} ${shortSince(checks.at)}${note}</span>`;
  };

  const LINK_NAMES = { github: 'GitHub polling', 'repo-fetch': 'Repo fetch', events: 'Events', wakes: 'Daily wakes', slack: 'Reviewer links' };
  // The Hub links sheet's list, one row per link with a green dot, a muted one while settling, or a red one
  // (docs/adr/2026-10-29-1639-one-board-registry-for-every-hub-feature.md).
  const LINK_DOTS = { ok: ['green', 'Working'], settling: ['grey', 'Settling'], broken: ['red', 'Not working'] };
  const linkRow = (l) => {
    const st = linkState(l);
    const [colour, label] = LINK_DOTS[st] || LINK_DOTS.broken;
    const detail = st === 'settling' ? `Settling: ${l.detail}` : l.detail;
    return `<li>${globalThis.BoardUI.iconText('dot', colour, '', { label })}<span><strong>${esc(LINK_NAMES[l.link] || l.link)}</strong><span class="sub">${esc(detail)}</span></span></li>`;
  };
  const linksList = (links) => (links?.length
    ? `<ul class="hub-links">${links.map(linkRow).join('')}</ul>`
    : '<p class="muted">The hub doesn\'t list this board yet. It picks a board up from the manifest on its next check.</p>');

  // The checklist a new board shows at the top until its session answered the ping and GitHub checks reach it; setup
  // is /api/board's, null once both pass. Cards can start meanwhile.
  const setupCard = (setup) => {
    if (!setup) return '';
    const step = (ok, done, waiting) => `<li>${globalThis.BoardUI.iconText('dot', ok ? 'green' : 'orange', ok ? done : waiting)}</li>`;
    return `<h2>Connecting this board</h2><ul class="setup-steps">
      ${step(setup.events, 'Claude answered the ping', 'Waiting for Claude to answer the ping')}
      ${setup.github === undefined ? '' : step(setup.github, 'GitHub checks reach this board', 'Waiting for the hub\'s next GitHub check')}
    </ul>`;
  };
  // The server's checks.requested says whether a page's check-github request is waiting (domain.mjs checksOf).
  const pendingCheck = (checks) => checks?.requested?.state === 'pending';
  const refreshIcon = (size) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>`;
  // The GitHub line's own refresh, spinning and resting while a request is pending. It sits in the lane's summary, so
  // it is aria-disabled, not disabled: a resting tap must still reach app-header.js's handler, which keeps the lane from folding.
  const githubRefresh = (checks) => `<button class="ghost gh-refresh${pendingCheck(checks) ? ' spinning' : ''}" type="button" data-check-github aria-label="Check GitHub" title="Check GitHub"${pendingCheck(checks) ? ' aria-disabled="true"' : ''}>${refreshIcon(14)}</button>`;

  // Which header controls take taps, and whether refresh spins. The header paints them disabled with refresh spinning;
  // both turn on together once the first board load has answered or failed.
  // Offline, refresh stays on so a tap can retry the load (docs/adr/2026-10-29-1639-the-board-shows-github-checks-and-watcher-health.md),
  // and Settings opens its read-only copy (docs/adr/2026-11-06-0135-a-board-out-of-reach-keeps-its-copy-or-shows-a-landing.md).
  const headerControls = ({ wired = false, boardSettled = false, reloading = false } = {}) => {
    const ready = wired && boardSettled && !reloading;
    return { refresh: ready, settings: ready, spin: !boardSettled || reloading };
  };

  // docs/adr/2026-11-17-1500-the-board-menu-shows-how-to-join-the-orchestrator-in-a-terminal.md
  // Join in terminal, in the board menu the board's name opens. join is /api/board's (hub/sessions.mjs joinOf),
  // {command} or null, which the saved copy holds too. Its state: 'down' while the server doesn't answer (link
  // offline), else by the session's watcher (checks.watcher): 'awake' running, 'asleep', 'starting' (the hub starting
  // or resuming it for a wait), 'none' with no session yet, else 'deaf', not listening.
  const joinState = (join, { watcher, link = 'online' } = {}) => (!join ? 'none'
    : link === 'offline' ? 'down'
    : watcher === 'starting' ? 'starting'
    : watcher === 'asleep' ? 'asleep'
    : watcher === 'running' ? 'awake' : 'deaf');
  // Each state's dot colour and word, the menu row's word where it differs (AGENTS.md colour priority).
  const JOIN_STATES = Object.freeze({
    awake: { colour: 'green', word: 'Running' },
    asleep: { colour: 'grey', word: 'Asleep' },
    starting: { colour: 'orange', word: 'Starting' },
    none: { colour: 'grey', word: 'No session yet' },
    down: { colour: 'red', word: 'Server not answering', row: 'Not answering' },
    deaf: { colour: 'red', word: 'Not listening' },
  });
  const TERMINAL = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 7 5 5-5 5"/><path d="M12 18h7"/></svg>';
  const COPY = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>';
  const PAUSE = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5v14"/><path d="M15 5v14"/></svg>';
  const PLAY = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 4.5v15l12-7.5Z"/></svg>';
  const RESTART = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v5h-5"/></svg>';
  const HOURGLASS ='<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 22h14"/><path d="M5 2h14"/><path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"/><path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"/></svg>';
  const SLIDERS = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h10"/><path d="M18 6h2"/><circle cx="16" cy="6" r="2"/><path d="M4 12h2"/><path d="M10 12h10"/><circle cx="8" cy="12" r="2"/><path d="M4 18h12"/><circle cx="18" cy="18" r="2"/></svg>';
  // The board menu's rows, in order: Active waits, its count on its right in the strongest tone (ui-waits.js waitsTone), at 0
  // a plain 0 that opens nothing; Show, with show {words, on}: what the board filter shows (ui-cards.js filterWords) on
  // its right, orange while on, opening the second level (boardShowMenu; docs/adr/2026-12-04-1107-the-board-filter-is-the-board-menus-show-row.md); Join in terminal with the session's state on its right; Repo review (the bulb), absent
  // while the board has no repo, with arch {running, at} saying whether a review runs or when the last one was; Pause or
  // Resume, with pause {paused, mine, words}: paused is the board's gate holding, mine that the owner's Pause board holds it,
  // words when it ends. A pause that isn't the board's own is shown but can't be tapped, as Resume wouldn't end it.
  // Restart, with restart {busy}, follows it for a board whose server the hub runs: busy while its request is out.
  // Settings is last: the link the shell opens as Board Settings (aria-disabled until `settings`, the header's controls, is on).
  const boardMenu = (state, { waits = { count: 0 }, show = { words: 'All', on: false }, settings = true, arch = null, pause = null, restart = null } = {}) => {
    const { iconText, GEAR, BULB } = globalThis.BoardUI;
    const s = JOIN_STATES[state];
    const row = (attrs, icon, name, right, tag = 'button') => `<${tag} role="menuitem" class="board-menu-item" ${attrs}>${icon}<span>${name}</span>${right}</${tag}>`;
    const rows = [row(`type="button" data-waits aria-haspopup="dialog"${waits.count ? '' : ' aria-disabled="true" disabled'}`, HOURGLASS, 'Active waits', `<span class="menu-count${waits.count ? ` tone-${waits.tone}` : ''}">${waits.count}</span>`),
      row('type="button" data-show-open aria-haspopup="menu"', SLIDERS, 'Show', `<span class="show-val${show.on ? ' on' : ''}"><span>${esc(show.words)}</span><span class="show-chev" aria-hidden="true">›</span></span>`),
      row('type="button" data-join-open', TERMINAL, 'Join in terminal', iconText('dot', s.colour, s.row || s.word))];
    if (arch) {
      const day = new Date(arch.at).toLocaleDateString([], { month: 'short', day: 'numeric' });
      rows.push(row('type="button" data-arch-sheet aria-haspopup="dialog"', BULB, 'Repo review', arch.running ? iconText('dot', 'orange', 'Running') : iconText('dot', 'grey', arch.at ? `Last review ${day}` : 'No review yet')));
    }
    if (pause) {
      rows.push(!pause.paused ? row('type="button" data-pause-open aria-haspopup="dialog"', PAUSE, 'Pause', iconText('dot', 'green', 'Running'))
        : pause.mine ? row('type="button" data-pause-resume', PLAY, 'Resume', iconText('dot', 'grey', `Paused ${pause.words}`))
        : row('type="button" aria-disabled="true" disabled', PAUSE, 'Pause', iconText('dot', 'grey', `Paused ${pause.words}`)));
    }
    if (restart) rows.push(row(`type="button" data-restart-board${restart.busy ? ' aria-disabled="true" disabled' : ''}`, RESTART, restart.busy ? 'Restarting…' : 'Restart', ''));
    rows.push(row(`href="settings.html" id="settingsLink" aria-haspopup="dialog"${settings ? '' : ' aria-disabled="true" tabindex="-1"'}`, GEAR, 'Settings', '', 'a'));
    return rows.join('');
  };
  // The Show row's second level, in the board menu in place of its rows: a back row to them, then one choice per row,
  // choices [{id, name, count, tone, on}] in order (All, then the filter's boxes), each count in its box's tone and the
  // one shown ticked; with several boxes shown none is.
  const boardShowMenu = (choices) => '<button type="button" role="menuitem" class="board-menu-item show-back" data-show-back aria-label="Back to the board menu"><span class="show-chev big" aria-hidden="true">‹</span><span>Show</span></button><div class="show-hr" role="separator"></div>'
    + choices.map(({ id, name, count, tone, on }) => `<button type="button" role="menuitemradio" class="board-menu-item show-opt" data-show-pick="${id}" aria-checked="${on}"><span class="show-radio"></span><span>${esc(name)}</span><span class="show-n${tone ? ` ${tone}` : ''}">${count}</span></button>`).join('');
  // The sheet's inside: the state, the command with Copy (greyed with no Copy while asleep, a spinner with no text while
  // waking), how to leave it running, and what /exit does. Only a wait starts the orchestrator
  // (docs/adr/2026-12-09-0300-one-flow-starts-an-orchestrator-when-a-wait-needs-one.md).
  const joinSheet = (join, state) => {
    const s = JOIN_STATES[state];
    const head = `<p class="join-state">${globalThis.BoardUI.iconText('dot', s.colour, s.word)}</p>`;
    if (state === 'none') return `${head}<p>This board has no orchestrator session yet, so there is nothing to join.</p><p class="muted small">The hub starts one when something first waits on it; the command appears here then.</p>`;
    const copy = `<button type="button" class="join-copy" data-join-copy aria-label="Copy the command">${COPY}<span>Copy</span></button>`;
    const button = state === 'asleep' ? ''
      : state === 'starting' ? '<button type="button" class="join-wake" aria-busy="true" aria-label="Starting" disabled></button>' : copy;
    const greyed = state === 'asleep' || state === 'starting';
    const note = state === 'asleep' ? 'Asleep: the hub starts it when something waits on it.'
      : state === 'starting' ? 'The hub is starting the orchestrator. The command works once it runs.'
      : state === 'down' ? 'From the saved copy, while the server doesn’t answer.'
      : state === 'deaf' ? 'Its session isn’t listening for the board’s events. The command opens it while it runs.' : '';
    return `${head}<div class="join-cmd${greyed ? ' asleep' : ''}"><code>${esc(join.command)}</code>${button}</div>`
      + `${note ? `<p class="muted small">${note}</p>` : ''}<p class="small"><kbd>←</kbd> (agent view) or <kbd>Ctrl+Z</kbd> (shell) leaves it running.</p><p class="muted small">/exit ends the session; the hub starts one when something next waits on it.</p>`;
  };

  Object.assign(globalThis.BoardUI, { GITHUB_PATH, statusLine,quiet, githubLine, remoteLine, brokenLinks, linksList, setupCard, pendingCheck, githubRefresh, refreshIcon, headerControls, joinState, JOIN_STATES, boardMenu, boardShowMenu, joinSheet });
})();
