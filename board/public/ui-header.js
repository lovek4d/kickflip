// The board header's time and the In Review header's GitHub line, with when a refresh asks for a check. Needs ui.js.
(function () {
  const { since, esc } = globalThis.BoardUI;
  // The header's short time beside refresh: `at` is when the host last answered the page (app-header.js landed). It reads that age;
  // the board's other states only move its title; the logo's arrows show the state (docs/adr/2026-12-26-0700-the-logos-arrows-show-the-state.md), and the span
  // takes `late` past a minute old, which base.css turns orange with the arrow. orchestrator is
  // /api/board's, the state the menu reads (joinState), with its limitResets, when the usage limit that pauses it resets.
  // link is 'online', 'offline' (the last board load failed) or 'reconnecting' (a refresh tap is retrying it, and the icon spins).
  // neverSignedIn is /api/board's: the login that is missing was never made, which the hub page's button words Sign in.
  const loggedOutWords = (neverSignedIn) => (neverSignedIn ? 'Claude isn’t signed in yet: tap Sign in on' : 'Claude is logged out: tap Reauth on');
  const statusLine = (at, { link = 'online', orchestrator, limitResets, neverSignedIn = false } = {}) => {
    const reason = link === 'offline' ? "Offline: can't reach the host"
      : orchestrator === 'loggedout' ? `${loggedOutWords(neverSignedIn)} the hub page`
      : orchestrator === 'deaf' ? 'Claude not listening'
      : link === 'reconnecting' ? 'Reconnecting…'
      : orchestrator === 'paused' ? `Paused: Claude’s usage limit is reached, resets ${globalThis.BoardUI.usageClock(limitResets)}`
      : orchestrator === 'starting' || orchestrator === 'waking' ? 'Starting: the hub is starting its orchestrator'
      : orchestrator === 'asleep' ?'Asleep: the hub starts its orchestrator when something waits on it' : '';
    if (!at && !reason) return '';
    const title = [reason, at && `Updated ${since(at)}: the host last answered`].filter(Boolean).join('. ');
    const late = at && Date.now() - Date.parse(at) > 60000;
    return `<span class="fresh${late ? ' late' : ''}" title="${esc(title)}">${at ? shortSince(at) : ''}</span>`;
  };
  // The page has heard nothing from the host for this long: every live count greys out (base.css .quiet) until an answer comes.
  const QUIET_AFTER = 5 * 60000;
  const quiet = (at, now = Date.now()) => Boolean(at) && now - Date.parse(at) > QUIET_AFTER;
  const shortSince = (iso) => {
    const s = (Date.now() - Date.parse(iso)) / 1000;
    return s < 60 ? 'now' : s < 3600 ? Math.round(s / 60) + ' min' : s < 86400 ? Math.round(s / 3600) + ' h' : Math.round(s / 86400) + ' d';
  };
  // GitHub's logo guidelines forbid altering the mark, so it stays filled rather than a line icon (docs/adr/2026-10-29-1639-icons-are-sf-symbol-style-line-icons.md).
  // The path alone, on a 16 by 16 box, also marks the External tickets picker's GitHub row (tickets-control.js).
  const GITHUB_PATH = '<path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8z"/>';
  const GITHUB_MARK = `<svg class="gh-mark" width="14" height="14" viewBox="0 0 16 16" fill="currentColor" role="img" aria-label="GitHub"><title>GitHub</title>${GITHUB_PATH}</svg>`;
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
  const REMOTE_MARK = '<svg class="gh-mark" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="8" r="2.5"/><path d="M6 8.5v7"/><path d="M18 10.5c0 4-6 3-11 6"/></svg>';
  const remoteLine = (remote, { links = null } = {}) => `<span class="github remote" title="This board’s repo">${linksMark(links, REMOTE_MARK)} <span class="remote-name">${esc(remote.name)}</span></span>`;
  // The In Review header's right end. tap is the ↻'s own check (app-header.js), if any: {state: 'checking' | 'retrying' |
  // 'failed', words: why it failed}.
  const githubLine = (checks, { links = null, tap = null } = {}) => {
    const mark = linksMark(links);
    if (tap?.state === 'checking') return `<span class="github">${mark} Checking…</span>`;
    if (tap) return `<span class="github failed">${mark} <span>${tap.state === 'retrying' ? 'retrying…' : esc(tap.words)}</span></span>`;
    if (!checks?.at) return `<span class="github idle" title="GitHub not checked yet">${mark} not checked</span>`;
    const title = `GitHub checked ${since(checks.at)}${checks.idle ? '; no task shows an open PR' : checks.late ? '; checks are late' : ''}`;
    const note = checks.late && !checks.idle ? ' · checks are late' : '';
    return `<span class="github${checks.late && !checks.idle ? ' late' : ''}${checks.idle ? ' idle' : ''}" title="${title}">${mark} ${shortSince(checks.at)}${note}</span>`;
  };

  // The Hub links sheet's list, one row per link, named by ui-sidebar.js LINK_NAMES, with a green dot, a muted one while
  // settling, or a red one (docs/adr/2026-10-29-1639-one-board-registry-for-every-hub-feature.md).
  const LINK_DOTS = { ok: ['green', 'Working'], settling: ['grey', 'Settling'], broken: ['red', 'Not working'] };
  const linkRow = (l) => {
    const st = linkState(l);
    const [colour, label] = LINK_DOTS[st] || LINK_DOTS.broken;
    const detail = st === 'settling' ? `Settling: ${l.detail}` : l.detail;
    return `<li>${globalThis.BoardUI.iconText('dot', colour, '', { label })}<span><strong>${esc(globalThis.BoardUI.LINK_NAMES[l.link] || l.link)}</strong><span class="sub">${esc(detail)}</span></span></li>`;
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
  const refreshIcon = (size) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>`;
  // The GitHub line's own refresh, spinning and resting while its check is out, and pulsing red while it retries, when
  // a tap tries now. It sits in the lane's summary, so it is aria-disabled, not disabled: a resting tap must still reach
  // app-header.js's handler, which keeps the lane from folding.
  const githubRefresh = (tap) => {
    const checking = tap?.state === 'checking', retrying = tap?.state === 'retrying';
    const label = retrying ? 'GitHub not checked, retrying' : 'Check GitHub';
    return `<button class="ghost gh-refresh${checking ? ' spinning' : ''}${retrying ? ' changing retrying' : ''}" type="button" data-check-github${retrying ? ' data-send="github-check"' : ''} aria-label="${label}" title="${label}"${checking ? ' aria-disabled="true"' : ''}>${refreshIcon(14)}</button>`;
  };

  // Which header controls take taps, and whether refresh spins. The header paints them disabled with refresh spinning;
  // both turn on together once the first board load has answered or failed.
  // Offline, refresh stays on so a tap can retry the load (docs/adr/2026-10-29-1639-the-board-shows-github-checks-and-watcher-health.md),
  // and Settings opens its read-only copy (docs/adr/2026-11-06-0135-a-board-out-of-reach-keeps-its-copy-or-shows-a-landing.md).
  const headerControls = ({ wired = false, boardSettled = false, reloading = false } = {}) => {
    const ready = wired && boardSettled && !reloading;
    return { refresh: ready, settings: ready, spin: !boardSettled || reloading };
  };

  // docs/adr/2026-11-17-1500-the-board-menu-shows-how-to-join-the-orchestrator-in-a-terminal.md
  // [One Orchestrator row holds its state, joining it and Restart](../../docs/adr/2026-12-24-1303-one-orchestrator-row-holds-its-state-joining-it-and-restart.md)
  // [Exit stops the orchestrator, and the next wait starts a new one](../../docs/adr/2026-12-24-2120-exit-stops-the-orchestrator-and-the-next-wait-starts-a-new-one.md)
  // [One status says how the orchestrator is, in the sidebar too](../../docs/adr/2026-12-25-0106-one-status-says-how-the-orchestrator-is-in-the-sidebar-too.md)
  // The orchestrator's state, on the board menu's Orchestrator row and in the sheet it opens, a key of ui-enums.js
  // JOIN_STATES: 'down' while the server doesn't answer (link offline), else /api/board's orchestrator
  // (board/with-hub.mjs orchestratorState), which the sidebar reads too; 'deaf' before a board has loaded.
  const joinState = ({ orchestrator = 'deaf', link = 'online' } = {}) => (link === 'offline' ? 'down' : orchestrator);
  // A state's mark. waking draws as the threads' waking up does, since counting how long its wait has gone on.
  const stateMark = (state, word, since) => (state === 'waking' ? globalThis.BoardUI.grayPulse(word, since)
    : globalThis.BoardUI.iconText('dot', globalThis.BoardUI.JOIN_STATES[state].colour, word));
  // Whether the sheet offers Exit: a session runs, whatever its state's word, or one that doesn't left the board not
  // listening, an outage an exit ends (hub/exit-orchestrator.mjs).
  const canExit = (join, state) => Boolean(join) && (join.running || state === 'deaf');
  const TERMINAL = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 7 5 5-5 5"/><path d="M12 18h7"/></svg>';
  const COPY = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>';
  const DOOR = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/></svg>';
  const SLIDERS = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h10"/><path d="M18 6h2"/><circle cx="16" cy="6" r="2"/><path d="M4 12h2"/><path d="M10 12h10"/><circle cx="8" cy="12" r="2"/><path d="M4 18h12"/><circle cx="18" cy="18" r="2"/></svg>';
  // The board menu's rows, in order: Filters, with show {words, on}: what the board filter shows (ui-cards.js filterWords)
  // on its right, orange while on, opening the second level (boardShowMenu; docs/adr/2026-12-04-1107-the-board-filter-is-the-board-menus-show-row.md);
  // Orchestrator, its state (joinState, with its wakingSince) on its right, then how many tasks still wait on it (waiting:
  // the sheet's own number, ui-waits.js waitsSplit), plain text (docs/adr/2026-12-26-0848-the-waits-count-is-plain-text.md)
  // and none at 0, opening its sheet (joinSheet); and Settings,
  // the link the shell opens as Board Settings (aria-disabled until `settings`, the header's controls, is on).
  const boardMenu = (state, { wakingSince = null, waiting = 0, show = { words: 'All', on: false }, settings = true } = {}) => {
    const { GEAR, JOIN_STATES } = globalThis.BoardUI;
    const s = JOIN_STATES[state];
    const row = (attrs, icon, name, right, tag = 'button') => `<${tag} role="menuitem" class="board-menu-item" ${attrs}>${icon}<span>${name}</span>${right}</${tag}>`;
    return row('type="button" data-show-open aria-haspopup="menu"', SLIDERS, 'Filters', `<span class="show-val${show.on ? ' on' : ''}"><span>${esc(show.words)}</span><span class="show-chev" aria-hidden="true">›</span></span>`)
      + row('type="button" data-join-open aria-haspopup="dialog"', TERMINAL, 'Orchestrator', `${stateMark(state, s.row || s.word, wakingSince)}${waiting ? `<span class="menu-count" title="${waiting} waiting">${waiting}</span>` : ''}`)
      + row(`href="settings.html" id="settingsLink" aria-haspopup="dialog"${settings ? '' : ' aria-disabled="true" tabindex="-1"'}`, GEAR, 'Settings', '', 'a');
  };
  // The Filters row's second level, in the board menu in place of its rows: a back row to them, then one choice per row,
  // choices [{id, name, count, tone, on}] in order (All, then the filter's boxes), each count in its box's tone and the
  // one shown ticked; with several boxes shown none is.
  const boardShowMenu = (choices) => '<button type="button" role="menuitem" class="board-menu-item show-back" data-show-back aria-label="Back to the board menu"><span class="show-chev big" aria-hidden="true">‹</span><span>Filters</span></button><div class="show-hr" role="separator"></div>'
    + choices.map(({ id, name, count, tone, on }) => `<button type="button" role="menuitemradio" class="board-menu-item show-opt" data-show-pick="${id}" aria-checked="${on}"><span class="show-radio"></span><span>${esc(name)}</span><span class="show-n${tone ? ` ${tone}` : ''}">${count}</span></button>`).join('');
  // What the state does to the tasks listed under it, as [its class, its words], '' with nothing to say: waits is whether
  // any task is listed, resets when the usage limit that pauses it ends, in words, and busy whether the busy host holds
  // something on this board (/api/board's heldBy), which never holds the orchestrator. neverSignedIn is statusLine's.
  function stateSays(state, { waits, resets, busy, neverSignedIn }) {
    if (state === 'down') return ['danger', 'From the saved copy, while the server doesn’t answer.'];
    if (state === 'loggedout') return ['danger', `${loggedOutWords(neverSignedIn)} <a href="/_hub/">the hub page</a>.${waits ? ' These wait until you do.' : ''}`];
    if (state === 'deaf') return ['danger', waits ? 'It isn’t hearing the board, so these stay here.' : 'It isn’t hearing the board.'];
    if (state === 'paused') return ['', `Claude’s usage limit is reached, so it can’t answer until ${esc(resets)}. What waits on it waits until then, your messages too.`];
    if (waits && (state === 'waking' || state === 'starting')) return ['', 'It takes these once it’s running.'];
    if (waits && state === 'asleep') return ['', 'The hub starts it for these.'];
    if (busy) return ['notice', waits ? 'This Mac is busy. That doesn’t hold these; new builds and test runs wait until it’s normal.' : 'This Mac is busy. New builds and test runs wait until it’s normal.'];
    return '';
  }
  // [The orchestrator's waits are in its one sheet](../../docs/adr/2027-01-01-1730-the-orchestrators-waits-are-in-its-one-sheet.md)
  // The Orchestrator sheet's parts around its list (ui-waits.js waitsBody), as HTML. → {state, foot}
  // state, above it: its state; how full its context window is (context: ui-sidebar.js contextLine), while a session
  // holds one; and what the state does to the list (stateSays, whose waits and busy it takes). Paused at the usage limit,
  // the state ends with when it resets (limitResets).
  // foot, always in reach: how to join it; and Exit, while there is a session to stop (canExit) or this page's exit is
  // out (exiting), over why the last one failed (failed, plain text). join is /api/board's (hub/sessions.mjs joinOf),
  // {command, running} or null with no session recorded, which the saved copy holds too.
  const joinSheet = (join, state, { context = '', wakingSince = null, limitResets = null, neverSignedIn = false, waits = false, busy = false, exiting = false, failed = '' } = {}) => {
    const held = join && state !== 'starting' && state !== 'waking';
    const { word } = globalThis.BoardUI.JOIN_STATES[state];
    const resets = state === 'paused' ? globalThis.BoardUI.usageClock(limitResets) : '';
    const [tone, says] = stateSays(state, { waits, resets, busy, neverSignedIn });
    return {
      state: `<div class="orch-top"><p class="join-state">${stateMark(state, resets ? `${word} · resets ${resets}` : word, wakingSince)}</p>${held ? context : ''}</div>${says ? `<p class="orch-says${tone ? ` ${tone}` : ''}">${says}</p>` : ''}`,
      foot: `<div class="orch-join">${joining(join, state)}</div>`
        + (exiting || canExit(join, state) ? `<div class="orch-exit"><p class="small muted">It will restart automatically when needed.</p><button type="button" class="filled-danger" data-exit${exiting ? ' disabled' : ''}>${DOOR}<span>${exiting ? 'Exiting…' : 'Exit'}</span></button>${failed ? `<p class="orch-failed" role="alert">${esc(failed)}</p>` : ''}</div>` : ''),
    };
  };
  // The command with Copy (greyed with no Copy while waking, or with its session stopped in a state that says so, a
  // spinner with no text while starting) and how to leave the session running; with no session recorded, when one comes.
  // One with no session that reads not listening has a start the hub won't make again by itself (hub/boards.mjs cantStart).
  const joining = (join, state) => {
    if (!join) {
      const why = state === 'waking' || state === 'starting' ? 'A new session is starting.' : state === 'deaf' ? 'No session is running, and the hub can’t start one.' : 'No session is running.';
      return `<p>${why}</p><p class="muted small">The command to join it appears here once it runs.</p>`;
    }
    const stopped = ['asleep', 'paused', 'loggedout'].includes(state) && !join.running;
    const greyed = stopped || state === 'waking' || state === 'starting';
    const button = state === 'starting' ? '<button type="button" class="join-wake" aria-busy="true" aria-label="Starting" disabled></button>'
      : greyed ? '' : `<button type="button" class="join-copy" data-join-copy aria-label="Copy the command">${COPY}<span>Copy</span></button>`;
    const note = stopped || state === 'waking' ? 'The command works once it’s running.'
      : state === 'starting' ? 'The hub is starting the orchestrator. The command works once it runs.'
      : state === 'deaf' ? 'Its session isn’t listening for the board’s events. The command opens it while it runs.' : '';
    return `<p>To join, run this in a terminal on the Mac that runs the hub:</p><div class="join-cmd${greyed ? ' asleep' : ''}"><code>${esc(join.command)}</code>${button}</div>`
      + `${note ? `<p class="muted small">${note}</p>` : ''}<p class="small"><kbd>←</kbd> (agent view) or <kbd>Ctrl+Z</kbd> (shell) leaves it running.</p>`;
  };

  Object.assign(globalThis.BoardUI, { GITHUB_PATH, statusLine,quiet, githubLine, remoteLine, brokenLinks, linksList, setupCard, githubRefresh, refreshIcon, headerControls, joinState, canExit, boardMenu, boardShowMenu, joinSheet });
})();
