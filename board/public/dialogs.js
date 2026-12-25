// Every confirmation, notice and press and hold on a page goes through this module
// (docs/adr/2026-12-08-0030-confirmations-are-the-pages-own.md). confirm and notice draw the page's own card, centred
// over the dimmed page, never the browser's window.confirm or window.alert, which Chrome suppresses in a tab that isn't
// the front window's active one. hold is their second mode, for an action a tap must not set off. Load before any page
// script that asks.
(function () {
  // A cover this tall is a keyboard; a hardware keyboard's bar of shortcuts is shorter.
  const KEYBOARD = 100;
  // Scrolls the text box being typed in, if it is in sheet, to between the header and the row of buttons that stick to
  // the top and the foot of its scroller, and inside the scroller's scroll-padding, the room it keeps for what covers it.
  function revealField(sheet) {
    const field = document.activeElement;
    if (!field?.matches('textarea, input') || !sheet.contains(field)) return;
    let scroller = field.parentElement;
    while (scroller !== sheet && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    const box = scroller.getBoundingClientRect();
    const { scrollPaddingTop, scrollPaddingBottom } = getComputedStyle(scroller);
    const top = (scroller.querySelector('.sheet-head')?.getBoundingClientRect().bottom ?? box.top) + (parseFloat(scrollPaddingTop) || 0) + 8;
    const bottom = (scroller.querySelector('.sheet-actions')?.getBoundingClientRect().top ?? box.bottom) - (parseFloat(scrollPaddingBottom) || 0) - 8;
    const at = field.getBoundingClientRect();
    if (at.top < top) scroller.scrollTop -= top - at.top;
    else if (at.bottom > bottom) scroller.scrollTop += Math.min(at.bottom - bottom, at.top - top);
  }
  // docs/adr/2026-12-25-1047-a-sheet-fits-above-the-keyboard-and-only-a-pull-from-its-top-closes-it.md
  // A sheet's height is CSS's 100dvh, which follows rotation and ignores the keyboard. iOS keeps fixed elements on the
  // layout viewport and slides the view over it, so below 900px, while a keyboard is up, the sheet is .resized: it fills
  // the part in view, --view-top and --view-height, and follows it (sheets.css). Otherwise --kb, the part of the layout
  // viewport covered, lifts the sheet's content above it. A pinch zoom also shrinks the view, and is no keyboard.
  function fitSheet(sheet) {
    const vv = window.visualViewport;
    let height = 0; // the view's height as last fitted
    const fit = () => {
      // innerHeight can read short while iOS slides the view.
      const covered = Math.max(window.innerHeight, document.documentElement.clientHeight) - vv.height;
      const resized = covered > KEYBOARD && vv.scale < 1.05 && !window.matchMedia('(min-width: 900px)').matches;
      const kb = resized ? 0 : Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      sheet.style.setProperty('--kb', kb + 'px');
      sheet.style.setProperty('--view-top', vv.offsetTop + 'px');
      sheet.style.setProperty('--view-height', vv.height + 'px');
      sheet.classList.toggle('kb', resized || kb > 0);
      sheet.classList.toggle('resized', resized);
      if (resized && vv.height !== height) revealField(sheet);
      height = vv.height;
    };
    const focused = () => { if (sheet.classList.contains('resized')) revealField(sheet); };
    sheet.classList.add('keyboard-sheet');
    fit();
    // A file picker closing returns focus to the window without a resize, so the sheet is measured again.
    const on = [[vv, 'resize', fit], [vv, 'scroll', fit], [window, 'focus', fit], [sheet, 'focusin', focused]];
    for (const [target, type, fn] of on) target.addEventListener(type, fn);
    return () => { for (const [target, type, fn] of on) target.removeEventListener(type, fn); };
  }
  // Focuses a sheet's field without the page scrolling, then scrolls the field into view once the keyboard is up: on the
  // viewport's next resize, or after 400ms when the keyboard was already up and no resize comes. Once. Returns the cancel,
  // for a view that unmounts first.
  function focusField(field) {
    field.focus({ preventScroll: true });
    const vv = window.visualViewport;
    let timer;
    const cancel = () => { clearTimeout(timer); vv?.removeEventListener('resize', reveal); };
    const reveal = () => { cancel(); field.scrollIntoView({ block: 'nearest' }); };
    vv?.addEventListener('resize', reveal);
    timer = setTimeout(reveal, 400);
    return cancel;
  }
  // docs/adr/2026-11-21-2300-new-board-and-new-course-share-one-source-field.md
  // New's one source field: Board's step 1, Course's optional "Learn from…" and Change repo's repo. It takes a GitHub
  // repo (listed, a link or owner/name), another git remote, or a folder on this Mac, its kind read from what is typed,
  // and empty it suggests by kind: Your repos, Other remotes, Folders on this Mac. use is board, course or change
  // (Change repo, which takes no folder). list() is the hub's /_hub/repos answer ({signedIn, repos, recent}), null while
  // it loads; reload() asks for it again. request fetches the hub's JSON. The sheet's form hands its events to handle(e),
  // and change() follows each change of state(): {status, repo?, place?, gitInit}, status empty (nothing typed), typing
  // (text that names no source yet), checking, ok, init (a folder that isn't a git repo, until Make it a git repo) or bad.
  // A board's repo row id is its GitHub owner/name, or the git link of a repo on another host, which the row names by
  // host/path and labels with its host where a GitHub row says Private or Public
  // (docs/adr/2026-11-02-1850-a-board-can-work-on-any-git-remote.md).
  const idOf = (r) => r.github || r.remote;
  const nameOf = (r) => r.github || r.name;
  const access = (r) => (r.remote ? r.host : r.private ? 'Private' : 'Public');
  function sourceField(root, { use, value = '', list, reload, request, signal, change = () => {} }) {
    const { esc } = BoardUI;
    let typed = value, status = 'empty', repo = null, place = null, gitInit = false, version = 0, timer;
    const label = use === 'course' ? 'Learn from… <span class="nb-optional">Optional</span>' : 'Source';
    root.innerHTML = `<label class="nb-field nb-source"><span>${label}</span><input name="source" type="search" value="${esc(typed)}" placeholder="Paste a link, owner/name or a path" autocomplete="off" autocapitalize="off" spellcheck="false"></label><div data-source-line></div><div data-source-list></div>`;
    const input = root.querySelector('[name="source"]');
    const show = (line, rows = '') => {
      root.querySelector('[data-source-line]').innerHTML = line;
      root.querySelector('[data-source-list]').innerHTML = rows;
      input.classList.toggle('nb-bad', status === 'bad');
    };
    const set = (next) => { status = next; change(state()); };
    const state = () => ({ status, typed, gitInit, ...(repo ? { repo } : {}), ...(place ? { place } : {}) });
    // One line under the field, a dot in the colour of what it says (AGENTS.md colour priority).
    const line = (colour, html, role = 'status') => `<p class="nb-line nb-line-${colour}" role="${role}">${BoardUI.iconText('dot', colour, '')}<span>${html}</span></p>`;
    const bad = (why) => line('red', esc(why), 'alert');
    const okLine = (name, tag, note, meaning) => line('green', `<strong>${esc(name)}</strong><span class="nb-repo-tag">${tag}</span> · ${esc(note)}<small>${esc(meaning)}</small>`);
    const repoRow = (r) => `<button type="button" class="nb-repo" data-repo="${esc(idOf(r))}"><strong>${esc(nameOf(r))}</strong><span class="nb-help">${esc(access(r))} · <time datetime="${esc(r.pushedAt)}">${r.pushedAt ? `Pushed ${esc(new Date(r.pushedAt).toLocaleString())}` : 'No pushes yet'}</time></span><span class="nb-help">${esc(r.description)}</span><span class="nb-local">${r.cloned ? `✓ Cloned${r.shared.length ? ` · shared with ${esc(r.shared.map((b) => b.title).join(', '))}` : ' · already cloned'}` : 'Not cloned yet'}</span></button>`;
    const pickRow = (value, name, note) => `<button type="button" class="nb-repo" data-source-pick="${esc(value)}"><strong>${esc(name)}</strong>${note ? `<span class="nb-help">${esc(note)}</span>` : ''}</button>`;
    const group = (title, body) => `<div class="nb-group"><h4>${title}</h4>${body}</div>`;
    const repos = () => list()?.repos || [];
    const matches = (q) => (r) => `${r.github} ${r.description}`.toLowerCase().includes(q.toLowerCase());
    // The suggestions by kind, those matching q.
    function suggestions(q) {
      const answer = list();
      const own = !answer ? '<p class="nb-help" role="status">Loading your repos…</p>'
        : !answer.signedIn ? '<p class="nb-help">GitHub isn’t connected: gh isn’t signed in on the host running Kickflip. Sign in there to see your repos.</p><code>gh auth login</code><p><button type="button" data-check-auth>Check again</button></p>'
          : ((found) => `<p class="nb-help" role="status">${found.length} of ${answer.repos.length} repos · Newest push first</p><div class="nb-repo-list">${found.map(repoRow).join('')}</div>${found.length ? '' : '<p class="nb-help">No matching repos. Try an owner or repo name.</p>'}`)(answer.repos.filter(matches(q)));
      const used = (by) => `Used by ${by.join(', ')}`;
      const remotes = (answer?.recent?.remotes || []).filter((r) => r.name.toLowerCase().includes(q.toLowerCase()));
      const folders = (answer?.recent?.folders || []).filter((f) => f.folder.toLowerCase().includes(q.toLowerCase()));
      return group('Your repos', own)
        + (remotes.length ? group('Other remotes', `<div class="nb-repo-list">${remotes.map((r) => pickRow(r.remote, r.name, used(r.by))).join('')}</div>`) : '')
        + group('Folders on this Mac', `${folders.length ? `<div class="nb-repo-list">${folders.map((f) => pickRow(f.folder, f.folder, used(f.by))).join('')}</div>` : ''}<p class="nb-help">Or type a folder’s path, such as ~/dev/…</p>`);
    }
    const emptyLine = () => (use === 'course' ? '<p class="nb-help">A repo or folder for /teach to read. Lessons stay in the course’s pages folder; leave it empty to learn a topic.</p>'
      : line('grey', 'No source yet: pick a repo, a remote or a folder.'));
    function chosen(r) {
      repo = r;
      const name = nameOf(r);
      const where = r.cloned ? `cloned${r.shared.length ? ` · shared with ${r.shared.map((b) => b.title).join(', ')}` : ''}` : 'not cloned yet';
      const note = `${access(r)}${r.listed === false ? ' · not in your list' : ''} · ${where}`;
      const meaning = use === 'course' ? `/teach reads ${name} (cloned into the shared clone home to be read); lessons stay in the course’s pages folder.`
        : r.cloned ? `Board works on ${name}: already cloned in the shared clone home.` : `Board clones ${name} into the shared clone home.`;
      set('ok');
      show(okLine(name, r.remote ? 'Git remote' : 'GitHub repo', note, meaning));
    }
    // What the hub found at a folder, for a board: green a repo with an origin, blue a repo that won't push, orange not a
    // repo yet (AGENTS.md colour priority).
    const found = () => (place.github ? ['green', `Git repo · github.com/${place.github} · ${place.branch}`]
      : place.remote ? ['green', `Git repo · ${place.remote} · ${place.branch}`]
        : place.git ? ['blue', 'Git repo · no remote · lands won’t push']
          : gitInit ? ['blue', 'Will be a git repo · no remote · lands won’t push'] : ['orange', 'Not a git repo']);
    const initToggle = () => `<label class="nb-box nb-init"><span><strong>Make it a git repo</strong><span class="nb-help">git init, and commit what’s there as the first commit. Applies when you tap Start.</span></span><input type="checkbox" class="toggle" name="git-init"${gitInit ? ' checked' : ''}></label>`;
    function folderLine() {
      if (use === 'course') return okLine(place.folder, 'Folder', place.git ? 'git repo' : 'plain folder', `/teach reads ${place.folder}; lessons are written to the course’s pages folder.`);
      const [colour, text] = found();
      const meaning = `Board works in its own worktree of ${place.folder}: no clone. Lands update the folder while it’s on the board’s branch.`;
      return `${line(colour, `<strong>${esc(place.folder)}</strong><span class="nb-repo-tag">Folder</span> · <span data-folder-line>${esc(text)}</span>${place.git || gitInit ? `<small>${esc(meaning)}</small>` : ''}`)}${place.git ? '' : initToggle()}`;
    }
    // Looks a typed path up after wait ms: the folders under it (/_hub/folders) and, unless it ends in a slash, what is
    // there (/_hub/folder, with read=1 for a course, which reads any folder). A newer keystroke drops an older answer.
    function lookFolder(q, mine, wait) {
      set('typing');
      show('', '');
      timer = setTimeout(async () => {
        const answer = (url) => fetch(url, { signal }).then(async (r) => ({ ok: r.ok, status: r.status, body: await r.json() }));
        let folders, at;
        try {
          [folders, at] = await Promise.all([answer(`/_hub/folders?q=${encodeURIComponent(q)}`), q.endsWith('/') ? null : answer(`/_hub/folder?path=${encodeURIComponent(q)}${use === 'course' ? '&read=1' : ''}`)]);
        } catch (e) { if (mine === version && !signal?.aborted) { set('bad'); show(bad(e.message)); } return; }
        if (mine !== version) return;
        const under = (folders.body.folders || []).filter((f) => f !== at?.body?.folder);
        const rows = under.length ? group('Folders on this Mac', `<div class="nb-repo-list" aria-label="Folders under ~">${under.map((f) => pickRow(f, f)).join('')}</div>`) : '';
        if (at?.ok) { place = at.body; set(place.git || use === 'course' ? 'ok' : 'init'); show(folderLine(), rows); return; }
        if (at && at.status !== 404) { set('bad'); show(bad(at.body.error), rows); return; }
        show(under.length ? '' : '<p class="nb-help">No folder there. Keep typing, or tap a suggestion.</p>', rows);
      }, wait);
    }
    // Asks the hub whether it can reach a pasted repo, after wait ms.
    function lookRepo(query, name, mine, wait) {
      set('checking');
      show(`<p class="nb-line" role="status">${globalThis.BoardUI.iconText('spinner', 'orange', '')}<span>Checking the hub can reach <strong>${esc(name)}</strong>…</span></p>`);
      const ask = async () => {
        try {
          const r = await request(`/_hub/repo?${query}`);
          if (mine === version) chosen(r);
        } catch (e) { if (mine === version && !signal?.aborted) { set('bad'); show(bad(`Can’t reach ${name}: ${e.message}`)); } }
      };
      if (wait) timer = setTimeout(ask, wait); else ask();
    }
    function search(text, { now = false } = {}) {
      const mine = ++version;
      clearTimeout(timer);
      typed = text;
      repo = null; place = null; gitInit = false;
      const q = text.trim();
      if (!q) { set('empty'); show(emptyLine(), suggestions('')); return; }
      if (/^(?:file:|[/~]|\.\.?\/)/i.test(q)) {
        lookFolder(q, mine, now ? 0 : 250);
        return;
      }
      const host = /^(?:[a-z][a-z\d+.-]*:\/\/(?:[^@/\s]+@)?|[^@/\s]+@)([^/:?#\s]+)/i.exec(q);
      if (host && !/^(?:www\.)?github\.com$/i.test(host[1])) {
        const name = q.replace(/^[a-z][a-z\d+.-]*:\/\//i, '').replace(/^[^@/\s]+@/, '').replace(/:(?!\d+\/)/, '/').replace(/:\d+\//, '/').replace(/\.git\/?$/i, '');
        lookRepo(`remote=${encodeURIComponent(q)}`, name, mine, 0);
        return;
      }
      const link = /^(?:https?:\/\/(?:www\.)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/\s?#]+\/[^/\s?#]+)(?:\/[^\s]*)?(?:[?#][^\s]*)?$/i.exec(q);
      const bare = /^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?\/[a-z\d_.-]{1,100}$/i.test(q);
      if (host && !link) { set('bad'); show(bad('That link doesn’t name a repo. Use github.com/owner/name.')); return; }
      if (!link && !bare) { set('typing'); show('', suggestions(q)); return; }
      const github = link ? link[1].replace(/\.git$/i, '') : q;
      const listed = repos().find((r) => r.github.toLowerCase() === github.toLowerCase());
      if (listed) { chosen(listed); return; }
      if (bare && repos().some(matches(q))) { set('typing'); show('', suggestions(q)); return; }
      lookRepo(`github=${encodeURIComponent(github)}`, github, mine, bare ? 500 : 0);
    }
    const fill = (text) => { input.value = text; search(text, { now: true }); };
    // → whether the event was the field's
    function handle(e) {
      const name = e.target.getAttribute?.('name');
      if (e.type === 'input' && name === 'source') { search(e.target.value); return true; }
      if (e.type === 'change' && name === 'git-init') {
        gitInit = e.target.checked;
        set(gitInit ? 'ok' : 'init');
        root.querySelector('[data-source-line]').innerHTML = folderLine();
        return true;
      }
      if (e.type !== 'click') return false;
      if (e.target.closest('[data-check-auth]')) { reload(); return true; }
      const pick = e.target.closest('[data-repo], [data-source-pick]');
      if (pick) { fill(pick.dataset.repo || pick.dataset.sourcePick); return true; }
      return false;
    }
    search(typed, { now: true });
    return {
      state, handle,
      // The hub's list arrived: suggestions and a typed owner/name read it again.
      refresh() { if (['empty', 'typing'].includes(status)) search(typed, { now: true }); },
      destroy() { ++version; clearTimeout(timer); },
    };
  }
  // New opens on a Board | Course switch when course is given: Board's step 1 is the one source field and
  // its step 2 the board's details, posted through save; Course takes a name, what to learn and an optional source, posted
  // through course (docs/adr/2026-11-18-0600-new-starts-a-board-or-a-teach-course.md).
  // A folder is a board on the owner's own repo, with no clone (docs/adr/2026-11-18-0724-a-new-board-can-anchor-on-a-folder-on-this-mac.md).
  // A disabled Next or Start says why above the buttons.
  function repoSheet({ save, course, onClose = () => {} }) {
    if (document.getElementById('newBoardSheet')) return () => {};
    const { esc } = BoardUI;
    const draft = { name: '', purpose: '', github: '', remote: '', folder: '', branch: '', tickets: { source: 'none' } };
    const courseDraft = { name: '', learn: '', typed: '' };
    let kind = 'board', boardTyped = '', place = null;
    let tickets, field = null, list = null;
    let selected, edited = false, sending = false, closed = false, generation = 0, linear;
    const controller = new AbortController();
    const el = BoardUI.makeSheet({
      id: 'newBoardSheet', labelledBy: 'newBoardTitle', centred: true,
      html: `<form class="nb-form">${BoardUI.sheetHead({ id: 'newBoardTitle', title: 'New', close: 'data-cancel-new', focus: true })}${course ? '<div class="segments nb-kind" role="group" aria-label="What to make"><button type="button" data-nb-kind="board" aria-pressed="true">Board</button><button type="button" data-nb-kind="course" aria-pressed="false">Course</button></div>' : ''}<div class="nb-body" data-repo-content></div><p class="nb-error" role="alert" hidden></p><div class="nb-foot sheet-actions"><p class="nb-reason" data-nb-reason hidden></p><div class="nb-actions"><button type="button" data-cancel-new>Cancel</button><button type="button" class="primary" data-nb-next hidden disabled>Next</button><button type="submit" class="primary" hidden disabled>Start</button></div></div></form>`,
      closed: () => {
        closed = true;
        leave();
        controller.abort();
        stopFitting();
        onClose();
      },
    });
    const stopFitting = fitSheet(el);
    const content = el.querySelector('[data-repo-content]');
    const form = el.querySelector('form');
    const start = el.querySelector('[type="submit"]');
    const next = el.querySelector('[data-nb-next]');
    const reason = el.querySelector('[data-nb-reason]');
    const error = el.querySelector('[role="alert"]');
    const named = (name) => el.querySelector(`[name="${name}"]`);
    const request = async (url, options = {}) => {
      const r = await fetch(url, { ...options, signal: controller.signal });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Could not load repos. Try again.');
      return d;
    };
    const fail = (e) => { if (!closed) { error.textContent = e.message; error.hidden = false; } };
    // A course's route as the hub makes it from the name (hub/routes.mjs routeFromName).
    const courseRoute = () => courseDraft.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 41).replace(/-+$/, '');
    const routeHelp = () => (courseRoute() ? `Opens at /${esc(courseRoute())}/` : 'Letters and digits make its address.');
    const say = (text) => { reason.textContent = text; reason.hidden = !text; };
    const SOURCE_WHY = { checking: 'Checking the source…', bad: 'Fix the source to continue.', init: 'Turn on Make it a git repo to continue.' };
    function sync() {
      if (kind === 'course') {
        const s = field.state();
        const sourceOk = s.status === 'empty' || s.status === 'ok';
        start.disabled = sending || !courseRoute() || !courseDraft.learn.trim() || !sourceOk;
        say(sending || !start.disabled ? '' : !courseRoute() ? 'Name the course to start.' : !courseDraft.learn.trim() ? 'Say what you want to learn to start.'
          : s.status === 'checking' ? SOURCE_WHY.checking : 'Fix the source, or clear it, to start.');
        return;
      }
      if (field) {
        const s = field.state();
        next.disabled = s.status !== 'ok';
        say(!next.disabled ? '' : SOURCE_WHY[s.status] || 'Choose a repo, a remote or a folder to continue.');
        return;
      }
      start.disabled = sending || !(draft.github || draft.remote || draft.folder) || !draft.branch || !draft.name.trim() || !draft.purpose.trim() || !tickets?.valid();
      say(sending || !start.disabled ? '' : !draft.branch ? 'Waiting for the branch list.' : !draft.name.trim() ? 'Name the board to start.'
        : !draft.purpose.trim() ? 'Add a description to start.' : 'Finish External tickets to start.');
    }
    // The hub's repos and recent sources, which every source field reads; fresh asks gh again.
    async function loadRepos(fresh = false) {
      list = null;
      field?.refresh();
      try { list = await request(`/_hub/repos${fresh ? '?fresh=1' : ''}`); }
      catch (e) { if (closed) return; list = { signedIn: false, repos: [] }; fail(e); }
      if (!closed) field?.refresh();
    }
    const mountField = (root, use, value) => sourceField(root, { use, value, list: () => list, reload: () => loadRepos(true), request, signal: controller.signal,
      change(s) { if (kind === 'course') courseDraft.typed = s.typed; else boardTyped = s.typed; if (field) sync(); } });
    function leave() {
      tickets?.destroy();
      tickets = null;
      field?.destroy();
      field = null;
      ++generation;
      selected = null;
      error.hidden = true;
    }
    function coursePane() {
      leave();
      content.innerHTML = `<label class="nb-field"><span>Name</span><input name="course-name" type="text" value="${esc(courseDraft.name)}" required maxlength="60" autocomplete="off"><span class="nb-help" data-course-route>${routeHelp()}</span></label>`
        + `<label class="nb-field"><span>What do you want to learn?</span><textarea name="learn" rows="3" required maxlength="1000">${esc(courseDraft.learn)}</textarea><span class="nb-help">Start runs /teach and writes lesson 1.</span></label><div data-source></div>`;
      next.hidden = true;
      start.hidden = false;
      field = mountField(content.querySelector('[data-source]'), 'course', courseDraft.typed);
      sync();
    }
    function switchKind(value) {
      if (value === kind) return;
      kind = value;
      el.querySelectorAll('[data-nb-kind]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.nbKind === kind)));
      if (kind === 'course') coursePane(); else picker();
    }
    // Step 1: the source field, then Next.
    function picker() {
      leave();
      content.innerHTML = `<p class="nb-next nb-step">Step 1 of 2 · Choose a source</p><div data-source></div>`;
      start.hidden = true;
      next.hidden = false;
      field = mountField(content.querySelector('[data-source]'), 'board', boardTyped);
      sync();
    }
    const back = () => `<button type="button" class="nb-back" data-back-repos>‹ Back</button>`;
    const stepTwo = (title) => `<p class="nb-next nb-step">Step 2 of 2 · ${title}</p>`;
    const dotLine = (colour, text) => BoardUI.iconText('dot', colour, text);
    const foundLine = (found) => (found.github ? dotLine('green', `Git repo · github.com/${found.github} · ${found.branch}`)
      : found.remote ? dotLine('green', `Git repo · ${found.remote} · ${found.branch}`)
        : found.git ? dotLine('blue', 'Git repo · no remote · lands won’t push')
          : dotLine('blue', 'Will be a git repo · no remote · lands won’t push'));
    // Step 2 for a folder: its line, its branch (main for a folder git init makes a repo), and the board's details.
    function folderDetails() {
      leave();
      Object.assign(draft, { github: place.github || '', remote: '', folder: place.path, branch: place.branch });
      selected = { clone: place.path, cloned: true };
      if (!edited) draft.name = place.folder.split('/').at(-1);
      next.hidden = true;
      const lands = place.github || place.remote ? `lands fast-forward ${place.branch} in this folder` : `lands fast-forward ${place.branch} and never push`;
      content.innerHTML = `${back()}${stepTwo('Board details')}<div class="nb-selected"><strong>${esc(place.folder)}</strong><span class="nb-help">${foundLine(place)}</span></div><label class="nb-field"><span>Default branch for this board</span><select name="branch"${place.git ? '' : ' disabled'}>${place.branches.map((b) => `<option value="${esc(b)}"${b === draft.branch ? ' selected' : ''}>${esc(b)}</option>`).join('')}</select><span class="nb-help" data-branch-help>${place.git ? `Read from the folder. New agents branch from ${esc(draft.branch)}.` : 'A new repo starts on main.'}</span></label>${detailFields()}<p class="nb-next">On this board, ${lands}. Agents work in worktrees off this folder.</p>`;
      mountTickets();
      start.hidden = false;
      sync();
    }
    const detailFields = () => `<label class="nb-field"><span>Name</span><input name="name" type="text" value="${esc(draft.name)}" required maxlength="60" autocomplete="off"></label><label class="nb-field"><span>Description</span><input name="purpose" type="text" value="${esc(draft.purpose)}" required maxlength="240" autocomplete="off"><span class="nb-help">Used by the hub for request routing</span></label>`;
    // The External tickets picker (tickets-control.js), above the last of the details' notes.
    function mountTickets() {
      content.querySelectorAll('.nb-next')[content.querySelectorAll('.nb-next').length - 1].insertAdjacentHTML('beforebegin', '<div class="nb-field tk-section" role="group" aria-labelledby="nbTicketsLabel"><span id="nbTicketsLabel">External tickets</span><span class="nb-help">Every task is a board task, T-1, T-2…, whatever is picked. External tickets gives each one a Linear or GitHub issue as well. You can change it in Board settings.</span><div data-board-tickets></div></div>');
      tickets = BoardDialogs.ticketsControl(content.querySelector('[data-board-tickets]'), { value: draft.tickets, linear, loadLinear: async () => (linear = await request('/_hub/api/linear')),
        repo: () => draft.github, title: () => draft.name.trim(), isNew: true, change(value) { draft.tickets = value; sync(); } });
    }
    // Step 2 for a repo: where it is cloned, its branch, and the board's details.
    async function pick(repo) {
      leave();
      selected = repo;
      const version = generation;
      const id = idOf(repo);
      draft.github = repo.github || '';
      draft.remote = repo.remote || '';
      draft.folder = '';
      draft.branch = '';
      if (!edited) draft.name = nameOf(repo).split('/').at(-1);
      next.hidden = true;
      const shared = repo.shared.map((b) => b.title).join(', ');
      content.innerHTML = `${back()}${stepTwo('Board details')}<div class="nb-selected"><strong>${esc(nameOf(repo))}</strong><span class="nb-help">${esc(access(repo))}</span><p>${repo.cloned ? shared ? `Shared with ${esc(shared)}` : 'Already cloned' : 'Clones to'}<code class="nb-clone">${esc(repo.clone)}</code></p></div><label class="nb-field"><span>Default branch for this board</span><select name="branch" disabled><option value="">Loading branches…</option></select><span class="nb-help" data-branch-help></span></label><p class="nb-next">Each board’s agents work in separate worktrees off this clone. Sharing the clone doesn’t share their working files.</p>${detailFields()}<p class="nb-next">The hub ${repo.cloned ? 'reuses the clone' : 'clones the repo'} and starts your board. You can keep using your other boards.</p>`;
      mountTickets();
      start.hidden = false;
      sync();
      try {
        const d = await request(`/_hub/branches?${draft.remote ? 'remote' : 'github'}=${encodeURIComponent(id)}`);
        if (closed || generation !== version) return;
        draft.branch = d.defaultBranch;
        if (!d.branches.includes(draft.branch)) draft.branch = d.branches[0] || '';
        named('branch').innerHTML = d.branches.map((b) => `<option value="${esc(b)}"${b === draft.branch ? ' selected' : ''}>${esc(b)}${b === d.defaultBranch ? ' (repo default)' : ''}</option>`).join('');
        named('branch').value = draft.branch;
        named('branch').disabled = false;
        el.querySelector('[data-branch-help]').textContent = draft.branch ? `New agents branch from ${draft.branch}.` : 'This repo has no branches yet.';
        sync();
      } catch (e) { fail(e); }
    }
    function nextStep() {
      const s = field.state();
      if (s.status !== 'ok') return;
      if (s.place) { place = s.place; folderDetails(); } else pick(s.repo);
    }
    const done = () => { if (!sending) BoardUI.closeSheet(el); };
    form.addEventListener('click', (e) => {
      if (sending) return;
      if (e.target.closest('[data-cancel-new]')) done();
      else if (e.target.closest('[data-nb-kind]')) switchKind(e.target.closest('[data-nb-kind]').dataset.nbKind);
      else if (e.target.closest('[data-nb-next]')) { if (!next.disabled) nextStep(); }
      else if (e.target.closest('[data-back-repos]')) picker();
      else field?.handle(e);
    });
    form.addEventListener('input', (e) => {
      if (field?.handle(e)) return;
      if (e.target.getAttribute('name') === 'name') { draft.name = e.target.value; edited = true; tickets?.nameChanged(); }
      if (e.target.getAttribute('name') === 'purpose') draft.purpose = e.target.value;
      if (e.target.getAttribute('name') === 'course-name') { courseDraft.name = e.target.value; el.querySelector('[data-course-route]').innerHTML = routeHelp(); }
      if (e.target.getAttribute('name') === 'learn') courseDraft.learn = e.target.value;
      sync();
    });
    form.addEventListener('change', (e) => {
      if (field?.handle(e)) return;
      if (e.target.getAttribute('name') === 'branch') {
        draft.branch = e.target.value;
        el.querySelector('[data-branch-help]').textContent = `New agents branch from ${draft.branch}.`;
        sync();
      }
    });
    // A course's source as the hub takes it (hub/new-course.mjs): github, remote or folder, else none.
    const courseSource = ({ repo, place: at }) => (at ? { folder: at.path } : repo ? (repo.remote ? { remote: repo.remote } : { github: repo.github }) : {});
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (sending || start.disabled || (kind === 'board' && !selected)) return;
      sending = true;
      sync();
      error.hidden = true;
      try {
        if (kind === 'course') {
          const s = field.state();
          await BoardUI.waitOn(start, course({ name: courseDraft.name.trim(), learn: courseDraft.learn.trim(), ...courseSource(s) }, s.repo));
          sending = false;
          BoardUI.closeSheet(el);
          return;
        }
        const repo = draft.folder ? { folder: draft.folder, ...(place.git ? {} : { git_init: true }) } : draft.remote ? { remote: draft.remote } : { github: draft.github };
        // Start waits (ui.js waitOn) until the hub answers; a new board's own start then shows in the sidebar.
        await BoardUI.waitOn(start, save({ name: draft.name.trim(), purpose: draft.purpose.trim(), ...repo, branch: draft.branch, tickets: tickets.read() }, selected));
        sending = false;
        BoardUI.closeSheet(el);
      } catch (e) { sending = false; fail(e); sync(); }
    });
    el.addEventListener('cancel', (e) => { e.preventDefault(); done(); });
    el.addEventListener('click', (e) => { if (BoardUI.onBackdrop(e, el)) done(); });
    picker();
    loadRepos();
    return () => { sending = false; el.close(); };
  }
  // A board's branch: a sheet with the branch picker for the board's fixed repo (repo is its settings' repoURL answer),
  // stacked over settings, saved through save({branch})
  // (docs/adr/2026-11-30-1200-a-boards-repo-is-fixed-only-its-branch-changes.md).
  function branchSheet({ repo, save, onClose = () => {} }) {
    const { esc } = BoardUI;
    const controller = new AbortController();
    let sending = false, closed = false;
    const el = BoardUI.makeSheet({
      id: 'branchSheet', labelledBy: 'branchSheetTitle',
      html: `<form class="nb-form">${BoardUI.sheetHead({ id: 'branchSheetTitle', title: 'Change branch', close: 'data-cancel-branch', focus: true })}<div class="nb-body"><div class="nb-selected"><strong>${esc(repo.github || repo.remote)}</strong></div><label class="nb-field"><span>Branch</span><select name="branch" disabled><option value="">Loading branches…</option></select><span class="nb-help">New agents branch from it. Open tasks keep their worktrees.</span></label></div><p class="nb-error" role="alert" hidden></p><div class="nb-foot sheet-actions"><div class="nb-actions"><button type="button" data-cancel-branch>Cancel</button><button type="submit" class="primary" disabled>Use branch</button></div></div></form>`,
      closed: () => {
        closed = true;
        controller.abort();
        stopFitting();
        onClose();
      },
    });
    const stopFitting = fitSheet(el);
    const select = el.querySelector('select');
    const use = el.querySelector('[type="submit"]');
    const error = el.querySelector('[role="alert"]');
    const done = () => { if (!sending) BoardUI.closeSheet(el); };
    el.addEventListener('click', (e) => { if (e.target.closest('[data-cancel-branch]') || BoardUI.onBackdrop(e, el)) done(); });
    const form = el.querySelector('form');
    form.addEventListener('change', (e) => { if (e.target === select) use.disabled = select.value === repo.branch; });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (sending || use.disabled) return;
      sending = true;
      use.disabled = true;
      error.hidden = true;
      try {
        await BoardUI.waitOn(use, save({ branch: select.value }));
        sending = false;
        BoardUI.closeSheet(el);
      } catch (e) { sending = false; use.disabled = false; error.textContent = e.message; error.hidden = false; }
    });
    el.addEventListener('cancel', (e) => { e.preventDefault(); done(); });
    fetch(`/_hub/branches?${repo.remote ? 'remote' : 'github'}=${encodeURIComponent(repo.github || repo.remote)}`, { signal: controller.signal })
      .then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error || 'Could not load branches. Try again.'); return d; })
      .then((d) => {
        if (closed) return;
        const branches = d.branches.includes(repo.branch) ? d.branches : [repo.branch, ...d.branches];
        select.innerHTML = branches.map((b) => `<option value="${esc(b)}"${b === repo.branch ? ' selected' : ''}>${esc(b)}${b === d.defaultBranch ? ' (repo default)' : ''}</option>`).join('');
        select.value = repo.branch;
        select.disabled = false;
      })
      .catch((e) => { if (!closed) { error.textContent = e.message; error.hidden = false; } });
    return () => { sending = false; el.close(); };
  }
  // The open card's finish: one card at a time, so a newer ask answers the open one no first.
  let asking = null;
  // The card: a title when the caller gives one, the message, the caller's markup after it (after), then Cancel (none on a
  // notice) and the primary button, named by the caller's labels and red with danger, for one that stops something. It opens
  // with the focus on the primary button and gives it back to what had it on close. → true for the primary button or
  // Enter off Cancel; false for Cancel, Escape, a tap on the dim area, the signal aborting or a newer ask. A signal
  // already aborted answers false without drawing it. Its keys go no further than the card, so a sheet or drawer
  // beneath never hears the Escape that closes it.
  function showCard(message, { signal, ok = 'OK', cancel = 'Cancel', notice = false, title = '', after = '', danger = false } = {}) {
    if (signal?.aborted) return Promise.resolve(false);
    asking?.(false);
    const { esc } = BoardUI;
    return new Promise((resolve) => {
      const previous = document.activeElement;
      const el = document.createElement('dialog');
      el.setAttribute('class', 'confirm-modal');
      el.setAttribute('role', notice ? 'alertdialog' : 'dialog');
      el.setAttribute('aria-describedby', 'confirmMessage');
      if (title) el.setAttribute('aria-labelledby', 'confirmTitle');
      el.innerHTML = '<div class="confirm-card">' + (title ? `<h2 class="confirm-title" id="confirmTitle">${esc(title)}</h2>` : '')
        + `<p class="confirm-message" id="confirmMessage">${esc(message)}</p>${after}<div class="confirm-actions">`
        + (notice ? '' : `<button type="button" data-confirm-no>${esc(cancel)}</button>`)
        + `<button type="button" class="${danger ? 'filled-danger' : 'primary'}" data-confirm-yes autofocus>${esc(ok)}</button></div></div>`;
      const finish = (answer) => {
        asking = null;
        signal?.removeEventListener('abort', aborted);
        el.close();
        el.remove();
        if (previous?.isConnected) previous.focus({ preventScroll: true });
        resolve(answer);
      };
      const aborted = () => finish(false);
      asking = finish;
      signal?.addEventListener('abort', aborted);
      el.addEventListener('click', (e) => {
        const hit = (selector) => /** @type {Element} */ (e.target).closest?.(selector);
        if (hit('[data-confirm-yes]')) finish(true);
        else if (hit('[data-confirm-no]') || BoardUI.onBackdrop(e, el)) finish(false);
        // A link in the card answers no, so the card never stays over what it opens; a task later, since a link taken
        // off the page before its click is done opens nothing.
        else if (hit('a[href]')) setTimeout(() => { if (asking === finish) finish(false); });
      });
      el.addEventListener('keydown', (e) => {
        e.stopPropagation();
        // A held Enter that opened the card from its button repeats into it: only a fresh press answers.
        if (e.key === 'Enter' && e.repeat) e.preventDefault();
        else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
        else if (e.key === 'Enter' && !e.target.closest?.('button, a[href]')) { e.preventDefault(); finish(true); }
      });
      el.addEventListener('cancel', (e) => { e.preventDefault(); finish(false); });
      document.body.appendChild(el);
      el.showModal();
      BoardUI.focusIn(el);
    });
  }
  // confirm(message, {signal, ok, cancel, title, after, danger}) → true or false; notice(message) → resolves once dismissed.
  const confirm = (message, opts) => showCard(message, opts);
  const notice = (message) => showCard(message, { notice: true }).then(() => {});
  // Press and hold (docs/adr/2026-12-02-0436-one-press-and-hold-module.md), for an action a tap must not set off: the
  // thread's script Run card (app-threads.js), the Host load sheet's orphan Stop (sidebar.js) and Board Settings' Close
  // board (view-settings.js).
  // hold(root, {selector, words, fire, ask, toast}) → off(), which removes every listener it added.
  // A button under root matching selector runs fire(button) only after a press of HOLD_MS: the main pointer held down on
  // it, or Space or Enter held while it has focus. Meanwhile it carries the class holding and --hold-ms, which its
  // .hold-fill grows by (base.css). Letting go sooner, the pointer leaving the button, or a touch becoming a swipe runs
  // nothing and toasts words.
  // A click no pointer or key made, as assistive tech sends since it can't hold, runs fire only once ask(button) resolves
  // true; ask is the caller's confirm above. The long-press menu stays shut on the button.
  const HOLD_MS = 900;
  const KEYS = new Set([' ', 'Enter']);
  // How far down a finger moves before the press is a swipe: where a sheet's drag starts (ui-sheet.js SWIPE.slop).
  const SWIPE_SLOP = 8;
  function hold(root, { selector, words, fire, ask, toast }) {
    let holding = null;
    const offs = [];
    const on = (target, type, fn) => {
      target.addEventListener(type, fn);
      offs.push(() => target.removeEventListener(type, fn));
    };
    const target = (ev) => {
      const button = ev.target.closest?.(selector);
      return button && root.contains(button) && !button.disabled ? button : null;
    };
    // Ends the hold; early is a let-go before it ran, which says how to run it.
    const end = (early) => {
      if (!holding) return;
      clearTimeout(holding.timer);
      holding.button.classList.remove('holding');
      holding = null;
      if (early) toast(words);
    };
    // press is the pointerdown that holds it; a key holds with none.
    const start = (button, press) => {
      end(false);
      button.style.setProperty('--hold-ms', `${HOLD_MS}ms`);
      button.classList.add('holding');
      holding = { button, press, timer: setTimeout(() => { end(false); fire(button); }, HOLD_MS) };
    };
    on(root, 'pointerdown', (ev) => {
      const button = target(ev);
      if (!button || ev.button !== 0) return;
      ev.preventDefault();
      start(button, { id: ev.pointerId, type: ev.pointerType, y: ev.clientY });
    });
    for (const type of ['pointerup', 'pointercancel']) on(document, type, () => end(true));
    on(root, 'pointerout', (ev) => { if (holding && ev.target.closest?.(selector) === holding.button && !holding.button.contains(ev.relatedTarget)) end(true); });
    // A touch or pen is captured by the button it lands on: sliding off sends no pointerout, and under the button's
    // touch-action: none a swipe sends no pointercancel (docs/adr/2026-12-04-0720-a-touch-hold-ends-by-where-the-finger-is.md).
    on(document, 'pointermove', (ev) => {
      const press = holding?.press;
      if (!press || press.type === 'mouse' || ev.pointerId !== press.id) return;
      const box = holding.button.getBoundingClientRect();
      const off = ev.clientX < box.left || ev.clientX > box.right || ev.clientY < box.top || ev.clientY > box.bottom;
      if (off || ev.clientY - press.y >= SWIPE_SLOP) end(true);
    });
    on(root, 'contextmenu', (ev) => { if (target(ev)) ev.preventDefault(); });
    // Space and Enter would click the button; held, they hold it instead.
    on(root, 'keydown', (ev) => {
      const button = KEYS.has(ev.key) && target(ev);
      if (!button) return;
      ev.preventDefault();
      if (!ev.repeat && !holding) start(button);
    });
    on(document, 'keyup', (ev) => {
      if (!KEYS.has(ev.key)) return;
      if (target(ev)) ev.preventDefault();
      end(true);
    });
    on(root, 'click', async (ev) => {
      const button = target(ev);
      if (button && ev.detail === 0 && await ask(button)) fire(button);
    });
    return () => { end(false); for (const off of offs.splice(0)) off(); };
  }


  // A question with more answers than confirm's two: a sheet with title, message, a button per choice ({value, label}),
  // the first the default, and Cancel. → the value tapped, or null for Cancel, Escape or a tap outside.
  function choose(title, message, choices) {
    const { esc } = BoardUI;
    return new Promise((resolve) => {
      let answer = null;
      const el = BoardUI.makeSheet({
        className: 'choose-sheet', labelledBy: 'chooseTitle', closed: () => resolve(answer),
        html: `${BoardUI.sheetHead({ id: 'chooseTitle', title: esc(title), close: 'data-choose-cancel' })}<p>${esc(message)}</p><div class="sheet-actions">`
          + choices.map((c, i) => `<button type="button" class="${i ? 'ghost' : 'primary'}" data-choose="${esc(c.value)}"${i ? '' : ' autofocus'}>${esc(c.label)}</button>`).join('')
          + '<button type="button" class="ghost" data-choose-cancel>Cancel</button></div>',
      });
      el.addEventListener('click', (e) => {
        const b = e.target.closest?.('[data-choose]');
        if (b) answer = b.dataset.choose;
        if (b || e.target.closest?.('[data-choose-cancel]') || BoardUI.onBackdrop(e, el)) BoardUI.closeSheet(el);
      });
    });
  }
  globalThis.BoardDialogs = { confirm, notice, hold, HOLD_MS, choose, fitSheet, focusField, repoSheet, branchSheet };
})();
