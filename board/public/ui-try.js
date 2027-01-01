// A build on the board page, a task's or main's: its one Build button and its build sheet's log and foot, and main's bar
// with its pull. Needs ui.js; load it before ui-cards.js.
(function () {
  const { esc, lasted, iconText } = globalThis.BoardUI;
  const EXTERNAL = { target: '_blank', rel: 'noopener' };
  // What opens a build that is up: an app installs, a website is visited.
  const openWord = (kind) => (kind === 'app' ? 'Install' : 'Visit');
  // A web run's try port: on the tailnet beside the page's own name, or on this host when the page is the host's own over
  // http, as it is while the tailnet is off (hub/try.mjs openPort).
  const tryURL = (run) => run.kind === 'web' ? run.port ? `${location.protocol === 'http:' ? 'http://127.0.0.1' : `https://${location.hostname}`}:${run.port}/` : null : run.url;
  const PHASES = { running: 'building', failed: 'failed', ready: 'up' };
  // A task's build, or null on an item with none to show: {phase: unread | idle | building | failed | up, id, kind, url, sha,
  // stale, untested, since, waits, acts}, waits being what one that hasn't its turn on the host yet waits behind, and acts
  // the sheet's buttons beside what opens it: Kill, Rebuild after a failure, or both on a stale build. An idle one can
  // start: the board has a build script and the task's branch has changes. An unread one, while the board's build file
  // can't be read, has its phase alone.
  // [One Build button carries a task's build](../../docs/adr/2026-12-23-0345-one-build-button-carries-a-tasks-build.md)
  function buildOf(it) {
    const t = it.kind === 'work' && it.lane !== 'done' && it.try;
    if (!t) return null;
    if (t.unread) return { phase: 'unread' };
    const phase = PHASES[t.state] || 'idle';
    if (phase === 'idle' && !(t.script && t.changes)) return null;
    const acts = phase === 'failed' ? ['Rebuild'] : phase === 'up' && t.stale ? ['Kill', 'Rebuild'] : ['Kill'];
    return { phase, id: t.id, kind: t.kind, url: phase === 'up' ? tryURL(t) : null, sha: t.sha, stale: t.stale, untested: t.untested, since: t.since, waits: t.waits, acts };
  }
  // The base branch's build in buildOf's shape, from the board's main (board/main-build.mjs), or null with none to show.
  // older: it isn't up yet and url opens the version from before it, whose commit is olderSha where that is known. Its
  // acts are Bump, which makes a build of the newest commit the owner's, or Rebuild, which starts over on the newest.
  // [The base branch's build has a task's Build button and sheet](../../docs/adr/2026-12-30-2240-the-base-branchs-build-has-a-tasks-button-and-sheet.md)
  function mainBuild(main) {
    const phase = main && PHASES[main.state];
    if (!phase) return null;
    const url = tryURL(main);
    const acts = phase === 'up' ? [] : phase === 'failed' || !main.newest ? ['Rebuild'] : main.tap ? [] : ['Bump'];
    return { phase, kind: main.kind, url, sha: main.sha, older: phase !== 'up' && Boolean(url), olderSha: main.serving?.sha, since: main.since, waits: main.waits, acts };
  }
  const FACES = { building: ['tone-notice', iconText('spinner', 'current', 'Building…')], failed: ['tone-danger', 'Build'], up: ['tone-ready', 'Built'] };
  // Build starts the task's build; every other state opens its build sheet (app-try.js).
  function buildButton(it) {
    const build = buildOf(it);
    if (!build) return '';
    if (build.phase === 'unread') return '<button type="button" class="build-button tone-quiet" data-build-unread aria-disabled="true" title="The board’s build file can’t be read.">Can’t tell</button>';
    if (build.phase === 'idle') return `<button type="button" data-build="${esc(it.key)}">Build</button>`;
    return openButton(build, it.key);
  }
  // The button of a build that is out, by its task's key or main.
  function openButton(build, key) {
    const [tone, face] = build.waits ? ['tone-normal', 'Waiting…'] : build.phase === 'up' && build.stale ? ['tone-quiet', FACES.up[1]] : FACES[build.phase];
    return `<button type="button" class="build-button ${tone}" data-build-open="${esc(key)}" aria-haspopup="dialog">${face}</button>`;
  }
  // [A tapped Install waits until the phone takes the app](../../docs/adr/2026-12-31-1830-a-tapped-install-waits-until-the-phone-takes-the-app.md)
  // The installs tapped, by their link: {waiting, at, ask, timer, note}. This device's own, kept while the page lives.
  const installs = new Map();
  const installWatchers = new Set();
  const PROMPTED_MS = 10_000, UNASKED_MS = 30_000;
  // The install's manifest or .apk under the board's installs/, or null for one the board doesn't hold.
  function installFile(url) {
    const link = new URL(url);
    const file = link.protocol === 'itms-services:' ? new URL(link.searchParams.get('url')) : link;
    return /\/installs\/(.+\.(?:plist|apk))$/.exec(file.pathname)?.[1] ?? null;
  }
  const redrawInstalls = () => { for (const fn of installWatchers) fn(); };
  // → off. fn runs as an install starts or ends its wait.
  const onInstall = (fn) => { installWatchers.add(fn); return () => installWatchers.delete(fn); };
  function armInstall(url, ms) {
    const wait = installs.get(url);
    clearTimeout(wait.timer);
    wait.timer = setTimeout(() => checkInstall(url), ms);
  }
  function endInstall(url, note = '') {
    const wait = installs.get(url);
    clearTimeout(wait.timer);
    Object.assign(wait, { waiting: false, note });
    redrawInstalls();
  }
  // Ends url's wait, or sets when to look again, by what the board has served since the tap.
  async function checkInstall(url) {
    const wait = installs.get(url);
    if (!wait?.waiting) return;
    const file = installFile(url);
    let served = null;
    // Out of reach, the times alone decide.
    if (file) try { served = await wait.ask(file); } catch { /* served stays unknown */ }
    if (installs.get(url) !== wait || !wait.waiting) return;
    const past = Date.now() - wait.at;
    const sinceTap = (age) => typeof age === 'number' && age <= past;
    if (sinceTap(served?.app)) endInstall(url);
    else if (sinceTap(served?.manifest)) {
      if (served.manifest >= PROMPTED_MS) endInstall(url); else armInstall(url, PROMPTED_MS - served.manifest);
    } else if (!file) {
      if (past >= PROMPTED_MS) endInstall(url); else armInstall(url, PROMPTED_MS - past);
    } else if (past >= UNASKED_MS) endInstall(url, 'The phone didn’t ask for the app.');
    else armInstall(url, UNASKED_MS - past);
  }
  const checkInstalls = () => { for (const url of installs.keys()) checkInstall(url); };
  // The one way a page opens an install: from a tap on a link to url, whose default opens it. → false while url's install
  // waits, and the tap is to open nothing. ask(file) → what the board has served of it (board/install-files.mjs ages).
  // The redraw waits for the tap to end, since a link taken off the page opens nothing.
  function openInstall(url, ask) {
    if (installs.get(url)?.waiting) return false;
    installs.set(url, { waiting: true, at: Date.now(), ask, note: '' });
    armInstall(url, installFile(url) ? UNASKED_MS : PROMPTED_MS);
    setTimeout(redrawInstalls, 0);
    return true;
  }
  // [An install's address is made when it is used](../../docs/adr/2026-12-31-2359-an-installs-address-is-made-when-it-is-used.md)
  // The link this page opens for a stored install link: the board's own build, stored as a path or under any name the host
  // has had, is on the address the page is on. root: the board's, as ClaudeSite.site has it.
  function installLink(link, root) {
    const ios = link.startsWith('itms-services:');
    const stored = ios ? new URL(link).searchParams.get('url') : link;
    const file = new URL(stored, `${root}/`);
    if (!stored.startsWith('/') && !file.pathname.startsWith(new URL('installs/', `${root}/`).pathname)) return link;
    const here = new URL(file.pathname, root).href;
    return ios ? `itms-services://?action=download-manifest&url=${here}` : here;
  }
  // The build sheet's foot: the build's acts beside what opens it, disabled while nothing is up. refusal: why the hub
  // refused the last tap. root: the board's address. [A stale build rebuilds in one tap, and an untested one says so](../../docs/adr/2026-12-24-0805-a-stale-build-rebuilds-in-one-tap.md)
  function buildFoot(build, refusal = '', root) {
    const stale = build.stale || build.older;
    const go = openWord(build.kind);
    const url = build.kind === 'app' && build.url ? installLink(build.url, root) : build.url;
    const install = build.kind === 'app' && url ? installs.get(url) : null;
    const note = [esc(refusal), build.waits && `${esc(build.waits[0].toUpperCase() + build.waits.slice(1))}.`, build.phase === 'up' && !build.url && `The build finished without ${build.kind === 'app' ? 'an install link' : 'an address'}.`,
      build.older && `${go} ${build.kind === 'app' ? 'gets' : 'opens'} ${build.olderSha ? `${esc(build.olderSha)}, ` : ''}the version from before this build.`, build.untested && 'Not tested yet.', install?.note].filter(Boolean).join(' ');
    const tone = stale ? 'build-button tone-quiet' : 'primary';
    const face = `${go}${stale ? ' (stale)' : ''}`;
    const open = !build.url ? `<button type="button" class="primary" disabled>${go}</button>`
      : install?.waiting ? `<button type="button" class="${tone}" disabled>${iconText('spinner', 'current', face)}</button>`
        : `<a class="button ${tone}" href="${esc(url)}"${build.kind === 'web' ? ` target="${EXTERNAL.target}" rel="${EXTERNAL.rel}"` : ' data-install'}>${face}</a>`;
    return `${note ? `<p class="build-note small muted" role="status">${note}</p>` : ''}<div class="send-actions">${build.acts.map((act) => `<button type="button" data-build-${act.toLowerCase()}>${act}</button>`).join('')}${open}</div>`;
  }
  // What Kill asks first, by what it ends.
  function killAsk(ref, build) {
    if (build.phase === 'building') return `Kill ${ref}’s build? It stops where it is.`;
    return `Kill ${ref}’s build? Its ${build.kind === 'app' ? 'install link stops working' : 'server stops'} until you tap Build.`;
  }
  // A terminal's escape codes: CSI (colours among them), OSC (links, titles) and the two-character ones.
  const ESCAPE = /(\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[^[\]]))/;
  // The colours a code's 0 to 15 name, as the board's (sheets.css .ansi-*); black and white are the text's own.
  const HUES = [null, 'red', 'green', 'yellow', 'blue', 'magenta', 'blue', null];
  const colourName = (n) => (n === 8 ? 'muted' : HUES[n % 8]);
  // A 256-colour number past 15 as [r, g, b]: a 6×6×6 cube, then greys.
  function cube(n) {
    if (n >= 232) return Array(3).fill(8 + 10 * (n - 232));
    const level = (v) => (v ? 55 + 40 * v : 0);
    return [level(Math.floor((n - 16) / 36)), level(Math.floor((n - 16) / 6) % 6), level((n - 16) % 6)];
  }
  // Applies a colour code's parameters to pen: {fg: 0 to 255, [r, g, b] or null, bold, dim}.
  function ink(pen, params) {
    const codes = params.split(';').map(Number);
    for (let i = 0; i < codes.length; i++) {
      const n = codes[i];
      if (n === 0) Object.assign(pen, { fg: null, bold: false, dim: false });
      else if (n === 1) pen.bold = true;
      else if (n === 2) pen.dim = true;
      else if (n === 22) pen.bold = pen.dim = false;
      else if (n >= 30 && n <= 37) pen.fg = n - 30;
      else if (n >= 90 && n <= 97) pen.fg = n - 82;
      else if (n === 39) pen.fg = null;
      else if (n === 38 || n === 48) {
        // 5;n is one of 256, 2;r;g;b a truecolour. A background (48) isn't drawn, and its numbers are skipped.
        const size = codes[i + 1] === 5 ? 2 : codes[i + 1] === 2 ? 4 : 0;
        if (n === 38 && size) pen.fg = size === 2 ? codes[i + 2] : codes.slice(i + 2, i + 5);
        i += size;
      }
    }
  }
  function inked(pen, text) {
    const rgb = Array.isArray(pen.fg) ? pen.fg : pen.fg > 15 ? cube(pen.fg) : null;
    const name = !rgb && pen.fg !== null && colourName(pen.fg);
    const classes = [name && `ansi-${name}`, pen.bold && 'ansi-bold', pen.dim && 'ansi-dim'].filter(Boolean).join(' ');
    // Mixed with the text's colour, so a pale or a dark one reads on either theme.
    const style = rgb ? ` style="color:color-mix(in srgb, rgb(${rgb.join(',')}) 75%, var(--text))"` : '';
    return classes || style ? `<span${classes ? ` class="${classes}"` : ''}${style}>${esc(text)}</span>` : esc(text);
  }
  // [Every line of a build's output shows its time into the build](../../docs/adr/2026-12-24-1100-every-line-of-a-builds-output-shows-its-time.md)
  // A build's output as ui-timed-lines.js takes it, times being the lines' ms into the build. A line rewritten with \r
  // is its latest writing, and colour codes are spans, a colour holding until a later code changes it, on any line.
  function outputLines(lines, times) {
    const pen = { fg: null, bold: false, dim: false };
    const written = (segment) => segment.split(ESCAPE).map((part, i) => {
      if (i % 2 === 0) return part && inked(pen, part);
      if (part[1] === '[' && part.endsWith('m')) ink(pen, part.slice(2, -1));
      return '';
    }).join('');
    return lines.map((line, i) => ({ at: times?.[i] ?? null, html: line.replace(/\r+$/, '').split('\r').map(written).at(-1) }));
  }
  const BRANCH = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="8" r="2.5"/><path d="M6 8.5v7"/><path d="M18 10.5c0 4-6 3-11 6"/></svg>';
  // Main's refresh icon on a board with an origin (docs/adr/2026-11-03-1914-a-local-boards-main-pulls-from-origin-on-its-own.md),
  // the header's refresh icon as a ghost button right of the timestamp: it spins while a pull runs or a tap waits on the
  // server, and turns red when the last pull failed, with the reason as a tooltip on hover or a popover that opens when a pull fails
  // (`open`). The Build button is left alone: it changes only once Main rebuilds. retrying: a pull the board doesn't have
  // yet has failed a try, so the icon pulses red beside the ✕ that takes it back.
  function mainPull(pull, { open = false, retrying = false } = {}) {
    if (!pull) return '';
    const busy = pull.running;
    const again = !busy && retrying;
    const failed = !busy && !again && pull.error;
    const label = busy ? 'Pulling main' : again ? 'Pull main: not sent, retrying' : failed ? pull.error : 'Pull main now';
    const why = failed ? `<span class="main-pull-why${open ? ' open' : ''}" role="tooltip">${esc(pull.error)}</span>` : '';
    const back = again ? `<button type="button" class="ghost icon send-x" data-main-pull-back aria-label="Dismiss the pull" title="Dismiss, main stays as it is">${globalThis.BoardUI.DISMISS}</button>` : '';
    return `<span class="main-pull"><button class="ghost gh-refresh${busy ? ' spinning' : ''}${again ? ' changing retrying' : ''}${failed ? ' failed' : ''}" type="button" data-main-pull aria-label="${esc(label)}"${busy || again ? ' aria-disabled="true"' : ''}>${globalThis.BoardUI.refreshIcon(14)}</button>${back}${why}</span>`;
  }
  // Main's bar is one row: the name, then the commit with its age and refresh icon, on the left; its Build
  // button, which opens the build sheet, on the right. When the left side doesn't fit, the commit group wraps to a second
  // line under the name; the button stays on line 1. While Main rebuilds, or after its new build failed, the old server
  // still answers (main.serving), and the bar names its commit.
  function mainBar(main, pulling) {
    if (!main) return '';
    const build = mainBuild(main);
    const shown = main.serving || main;
    const repoURL = main.slug ? `https://github.com/${main.slug}` : null;
    const plain = (href, inner) => repoURL ? `<a class="plain-link" href="${esc(href)}"${' target="_blank" rel="noopener"'}>${inner}</a>` : inner;
    return `<div class="tb-main" role="region" aria-label="Main’s version"><div class="tb-main-left"><div class="tb-main-name">${BRANCH}${plain(repoURL, `<span>${esc(main.slug)}</span>`)}</div>`
      + `<div class="tb-main-commit"><span class="tb-main-text"><strong>${esc(main.branch)}</strong>@${plain(`${repoURL}/commit/${shown.sha}`, `<code>${esc(shown.sha)}</code>`)} <span class="muted">${esc(lasted(shown.at))}</span></span>${mainPull(main.pull, pulling)}</div></div><div class="meta">${build ? openButton(build, 'main') : ''}</div></div>`;
  }
  Object.assign(globalThis.BoardUI, { buildOf, mainBuild, buildButton, buildFoot, killAsk, outputLines, mainBar, openInstall, onInstall, checkInstalls });
})();
