// A task's try run on the board page: its Serve or Build button, its Visit or Install badge with running, failed and
// stale states, and main's bar with its pull. Needs ui.js and ui-enums.js; load it before ui-cards.js.
(function () {
  const { esc, lasted, counted, badge, BUILDER_KIND, LINK_ARROW } = globalThis.BoardUI;
  const EXTERNAL = { target: '_blank', rel: 'noopener' };
  const serveWords = { go: 'Serve', going: 'serving…', failed: 'serve failed',
    autoSub: 'The hub serves each task after each push, and main after each merge.',
    saved: (on) => on ? 'Saved. Each push serves its task.' : 'Saved. Tasks wait for your Serve.' };
  const tryWords = (kind) => ({ ...serveWords, ...kind === 'app' ? {
    done: 'Install',
    current: 'Nothing new to serve: Install already has this task’s latest push.',
    busy: 'Serving now. The badge turns back into Install when the new build is ready.',
  } : {
    done: 'Visit',
    current: 'Nothing new to serve: Visit already shows this task’s latest push.',
    busy: 'Serving now. The badge turns back into Visit when the new server is up.',
  } });
  const spinner = '<span class="try-spin" aria-hidden="true"></span>';
  // A web run's try port: on the tailnet beside the page's own name, or on this host when the page is the host's own over
  // http, as it is while the tailnet is off (hub/try.mjs openPort).
  const tryURL = (run) => run.kind === 'web' ? run.port ? `${location.protocol === 'http:' ? 'http://127.0.0.1' : `https://${location.hostname}`}:${run.port}/` : null : run.url;
  function tryOf(it) {
    if (it.lane === 'done') return null;
    const t = it.try || (it.install ? { kind: 'app', state: 'ready', stale: it.install.older, sha: it.install.sha, url: it.install.url } : null);
    const run = t ? { ...t, url: tryURL(t) } : null;
    return it.builder?.kind === BUILDER_KIND.install ? { ...run, kind: run?.kind || 'app', state: 'running', since: it.builder.at } : run;
  }
  function installState(it) {
    const t = tryOf(it);
    if (!t) return null;
    const words = tryWords(t.kind);
    if (t.state === 'running') return { tone: 'notice', html: counted('', words.going, t.since, spinner), attrs: { role: 'status' } };
    if (t.state === 'failed') return { tone: 'danger', html: `${esc(words.failed)} ${LINK_ARROW}`, href: `#selectedCard=${encodeURIComponent(it.key)}`,
      title: 'The build script stopped with an error. Tap for its log in the task’s thread.', attrs: { 'data-try-log': it.key } };
    if (t.state !== 'ready' || !t.url) return null;
    return { tone: t.stale ? 'quiet' : 'ready', html: `${esc(words.done)}${t.stale ? ' (stale)' : ''} ${LINK_ARROW}`, href: t.url,
      title: t.sha ? `Built from ${t.sha}${t.stale ? '; the branch has newer commits' : ''}` : null, attrs: t.kind === 'web' ? EXTERNAL : {} };
  }
  function installChip(it) {
    const s = installState(it);
    return s ? badge(s.tone, s.html, { href: s.href, title: s.title, attrs: s.attrs }) : '';
  }
  function installButton(it) {
    const s = installState(it);
    if (!s) return '';
    const attrs = Object.entries({ href: s.href, title: s.title, ...s.attrs }).filter(([, v]) => v != null)
      .map(([k, v]) => ` ${k}="${esc(v)}"`).join('');
    const tag = s.href ? 'a' : 'span';
    return `<${tag} class="install tone-${s.tone}"${attrs}>${s.html}</${tag}>`;
  }
  // A card's Serve / Build, on a branch with changes while the board's Auto-build is off
  // (docs/adr/2026-11-02-1806-only-the-owner-or-auto-build-starts-a-card-run.md) or its serve was killed
  // (docs/adr/2026-12-10-0604-a-killed-serve-offers-serve-with-auto-build-on.md). A website card's serve that is
  // running or up has Kill in its place (docs/adr/2026-11-12-0112-a-card-serve-stays-up-while-its-worktree-does.md).
  function tryButton(it) {
    const t = tryOf(it);
    if (it.kind === 'work' && t?.kind === 'web' && ['running', 'ready'].includes(t.state)) {
      return `<button type="button" data-try-kill="${esc(it.key)}">Kill</button>`;
    }
    if (it.kind !== 'work' || !t?.script || (t.autoBuild && !t.killed) || !t.changes) return '';
    const words = tryWords(t.kind);
    const reason = t.state === 'running' ? words.busy : t.state === 'ready' && !t.stale ? words.current : '';
    const attrs = reason ? ` aria-disabled="true" title="${esc(reason)}" data-tip="${esc(reason)}"` : '';
    return `<button type="button" data-try="${esc(it.key)}"${attrs}>${t.state === 'failed' && !reason ? 'Retry' : words.go}</button>`;
  }
  const BRANCH = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="8" r="2.5"/><path d="M6 8.5v7"/><path d="M18 10.5c0 4-6 3-11 6"/></svg>';
  // Main's refresh icon on a board with an origin (docs/adr/2026-11-03-1914-a-local-boards-main-pulls-from-origin-on-its-own.md),
  // the header's refresh icon as a ghost button right of the timestamp: it spins while a pull runs or a tap waits on the
  // server, and turns red when the last pull failed, with the reason as a tooltip on hover or a popover that opens when a pull fails
  // (`open`). Visit is left alone: it changes only once Main rebuilds.
  function mainPull(pull, { open = false } = {}) {
    if (!pull) return '';
    const busy = pull.running;
    const failed = !busy && pull.error;
    const label = busy ? 'Pulling main' : failed ? pull.error : 'Pull main now';
    const why = failed ? `<span class="main-pull-why${open ? ' open' : ''}" role="tooltip">${esc(pull.error)}</span>` : '';
    return `<span class="main-pull"><button class="ghost gh-refresh${busy ? ' spinning' : ''}${failed ? ' failed' : ''}" type="button" data-main-pull aria-label="${esc(label)}"${busy ? ' aria-disabled="true"' : ''}>${globalThis.BoardUI.refreshIcon(14)}</button>${why}</span>`;
  }
  // Main's bar is one row: the name, then the commit with its age and refresh icon, on the left; Updating… or Update
  // failed and Visit on the right. When the left side doesn't fit, the commit group wraps to a second line under the
  // name; the state and Visit stay on line 1. While Main re-serves, or after its new build failed, the old server still
  // serves (main.serving): the bar names its commit and keeps Visit to it, with Updating… or Update failed beside it.
  function mainBar(main, pulling) {
    if (!main) return '';
    const words = tryWords(main.kind);
    const url = tryURL(main);
    const old = main.serving;
    const status = main.state === 'running' ? badge('notice', counted('', 'Updating…', main.since, spinner), { attrs: { role: 'status' } })
      : main.state === 'failed' ? badge('danger', 'Update failed', { button: true, attrs: { type: 'button', 'data-main-log': '', 'aria-haspopup': 'dialog' }, title: 'Read main’s build log and retry this tip.' }) : '';
    const visit = (main.state === 'ready' || old) && url ? badge('ready', `${words.done} ${LINK_ARROW}`, { href: url, attrs: main.kind === 'web' ? EXTERNAL : {} }) : '';
    const shown = old || main;
    const repoURL = main.slug ? `https://github.com/${main.slug}` : null;
    const plain = (href, inner) => repoURL ? `<a class="plain-link" href="${esc(href)}"${' target="_blank" rel="noopener"'}>${inner}</a>` : inner;
    return `<div class="tb-main" role="region" aria-label="Main’s version"><div class="tb-main-left"><div class="tb-main-name">${BRANCH}${plain(repoURL, `<span>${esc(main.slug)}</span>`)}</div>`
      + `<div class="tb-main-commit"><span class="tb-main-text"><strong>${esc(main.branch)}</strong>@${plain(`${repoURL}/commit/${shown.sha}`, `<code>${esc(shown.sha)}</code>`)} <span class="muted">${esc(lasted(shown.at))}</span></span>${mainPull(main.pull, pulling)}</div></div><div class="meta">${status}${visit}</div></div>`;
  }
  Object.assign(globalThis.BoardUI, { tryWords, tryButton, mainBar, installChip, installButton });
})();
