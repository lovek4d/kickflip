// A task's build on the board page: its one Build button and its build sheet's log and foot, and main's bar with its
// pull. Needs ui.js; load it before ui-cards.js.
(function () {
  const { esc, lasted, counted, badge, LINK_ARROW, iconText } = globalThis.BoardUI;
  const EXTERNAL = { target: '_blank', rel: 'noopener' };
  // What opens a build that is up: an app installs, a website is visited.
  const openWord = (kind) => (kind === 'app' ? 'Install' : 'Visit');
  const spinner = iconText('spinner', 'current', '');
  // A web run's try port: on the tailnet beside the page's own name, or on this host when the page is the host's own over
  // http, as it is while the tailnet is off (hub/try.mjs openPort).
  const tryURL = (run) => run.kind === 'web' ? run.port ? `${location.protocol === 'http:' ? 'http://127.0.0.1' : `https://${location.hostname}`}:${run.port}/` : null : run.url;
  const PHASES = { running: 'building', failed: 'failed', ready: 'up' };
  // A task's build, or null on an item with none to show: {phase: unread | idle | building | failed | up, kind, url, sha,
  // stale, untested, since, waits}, waits being what one that hasn't its turn on the host yet waits behind. An idle one can start: the board has a build script and the task's branch has changes. An unread one,
  // while the board's build file can't be read, has its phase alone.
  // [One Build button carries a task's build](../../docs/adr/2026-12-23-0345-one-build-button-carries-a-tasks-build.md)
  function buildOf(it) {
    const t = it.kind === 'work' && it.lane !== 'done' && it.try;
    if (!t) return null;
    if (t.unread) return { phase: 'unread' };
    const phase = PHASES[t.state] || 'idle';
    if (phase === 'idle' && !(t.script && t.changes)) return null;
    return { phase, kind: t.kind, url: phase === 'up' ? tryURL(t) : null, sha: t.sha, stale: t.stale, untested: t.untested, since: t.since, waits: t.waits };
  }
  const FACES = { building: ['tone-notice', iconText('spinner', 'current', 'Building…')], failed: ['tone-danger', 'Build'], up: ['tone-ready', 'Built'] };
  // Build starts the task's build; every other state opens its build sheet (app-try.js).
  function buildButton(it) {
    const build = buildOf(it);
    if (!build) return '';
    if (build.phase === 'unread') return '<button type="button" class="build-button tone-quiet" data-build-unread aria-disabled="true" title="The board’s build file can’t be read.">Can’t tell</button>';
    if (build.phase === 'idle') return `<button type="button" data-build="${esc(it.key)}">Build</button>`;
    const [tone, face] = build.waits ? ['tone-notice', 'Waiting…'] : build.phase === 'up' && build.stale ? ['tone-quiet', FACES.up[1]] : FACES[build.phase];
    return `<button type="button" class="build-button ${tone}" data-build-open="${esc(it.key)}" aria-haspopup="dialog">${face}</button>`;
  }
  // The build sheet's foot: Kill, Rebuild after a failure, or both on a stale build, beside what opens the build, disabled
  // until it is up. [A stale build rebuilds in one tap, and an untested one says so](../../docs/adr/2026-12-24-0805-a-stale-build-rebuilds-in-one-tap.md)
  function buildFoot(build) {
    const stale = build.phase === 'up' && build.stale;
    const acts = [...(build.phase === 'failed' ? [] : ['Kill']), ...(build.phase === 'failed' || stale ? ['Rebuild'] : [])];
    const go = openWord(build.kind);
    const note = [build.waits && `${esc(build.waits[0].toUpperCase() + build.waits.slice(1))}.`, build.phase === 'up' && !build.url && `The build finished without ${build.kind === 'app' ? 'an install link' : 'an address'}.`,
      stale && 'Newer commits on the branch.', build.untested && 'Not tested yet.'].filter(Boolean).join(' ');
    const open = build.url
      ? `<a class="button ${stale ? 'build-button tone-quiet' : 'primary'}" href="${esc(build.url)}"${build.kind === 'web' ? ` target="${EXTERNAL.target}" rel="${EXTERNAL.rel}"` : ''}>${go}${stale ? ' (stale)' : ''}</a>`
      : `<button type="button" class="primary" disabled>${go}</button>`;
    return `${note ? `<p class="build-note small muted" role="status">${note}</p>` : ''}<div class="send-actions">${acts.map((act) => `<button type="button" data-build-${act.toLowerCase()}>${act}</button>`).join('')}${open}</div>`;
  }
  // What Kill asks first, by what it ends.
  function killAsk(ref, build) {
    if (build.phase === 'building') return `Kill ${ref}’s build? It stops where it is.`;
    return `Kill ${ref}’s build? Its ${build.kind === 'app' ? 'install link stops working' : 'server stops'} until you tap Build.`;
  }
  // [Every line of a build's output shows its time into the build](../../docs/adr/2026-12-24-1100-every-line-of-a-builds-output-shows-its-time.md)
  // A time into a build: 0:03, 6:10, 1:02:03.
  function buildClock(ms) {
    const s = Math.floor(ms / 1000);
    const two = (n) => String(n % 60).padStart(2, '0');
    return s < 3600 ? `${Math.floor(s / 60)}:${two(s)}` : `${Math.floor(s / 3600)}:${two(Math.floor(s / 60))}:${two(s)}`;
  }
  // The lines of a build's output, each after a mark that sheets.css draws its time from, times being their ms into the
  // build. The mark holds no text, so a copy of the output is the output alone. With no times, the lines alone.
  const timedLines = (lines, times) => lines.map((line, i) => `${times?.[i] == null ? '' : `<span class="build-at" data-at="${buildClock(times[i])}"></span>`}${esc(line)}`).join('\n');
  // How many characters wide the column of times is, for output whose latest time is ms.
  const timesWidth = (ms) => Math.max(5, buildClock(ms).length);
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
  // name; the state and Visit stay on line 1. While Main rebuilds, or after its new build failed, the old server still
  // answers (main.serving): the bar names its commit and keeps Visit to it, with Updating… or Update failed beside it.
  function mainBar(main, pulling) {
    if (!main) return '';
    const url = tryURL(main);
    const old = main.serving;
    const status = main.state === 'running' ? badge('notice', counted('', 'Updating…', main.since, spinner), { attrs: { role: 'status' } })
      : main.state === 'failed' ? badge('danger', 'Update failed', { button: true, attrs: { type: 'button', 'data-main-log': '', 'aria-haspopup': 'dialog' }, title: 'Read main’s build log and retry this tip.' }) : '';
    const visit = (main.state === 'ready' || old) && url ? badge('ready', `${openWord(main.kind)} ${LINK_ARROW}`, { href: url, attrs: main.kind === 'web' ? EXTERNAL : {} }) : '';
    const shown = old || main;
    const repoURL = main.slug ? `https://github.com/${main.slug}` : null;
    const plain = (href, inner) => repoURL ? `<a class="plain-link" href="${esc(href)}"${' target="_blank" rel="noopener"'}>${inner}</a>` : inner;
    return `<div class="tb-main" role="region" aria-label="Main’s version"><div class="tb-main-left"><div class="tb-main-name">${BRANCH}${plain(repoURL, `<span>${esc(main.slug)}</span>`)}</div>`
      + `<div class="tb-main-commit"><span class="tb-main-text"><strong>${esc(main.branch)}</strong>@${plain(`${repoURL}/commit/${shown.sha}`, `<code>${esc(shown.sha)}</code>`)} <span class="muted">${esc(lasted(shown.at))}</span></span>${mainPull(main.pull, pulling)}</div></div><div class="meta">${status}${visit}</div></div>`;
  }
  Object.assign(globalThis.BoardUI, { buildOf, buildButton, buildFoot, killAsk, buildClock, timedLines, timesWidth, mainBar });
})();
