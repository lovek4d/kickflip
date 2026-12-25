// The External tickets picker New board and Board Settings share (docs/adr/2026-12-14-1440-the-external-tickets-picker-is-one-list.md):
// one list of Linear, GitHub issues and None, each with its mark and what it means, the picked row holding its detail.
// Adds ticketsControl to BoardDialogs, so it loads after dialogs.js; tickets-control.css draws it.
(function () {
  const mark = (box, body) => `<svg class="tk-ico" viewBox="0 0 ${box} ${box}" fill="currentColor" aria-hidden="true">${body}</svg>`;
  // Linear's mark is Simple Icons' linear.svg; GitHub's is the header's own.
  const MARKS = {
    linear: () => mark(24, '<path d="M2.886 4.18A11.982 11.982 0 0 1 11.99 0C18.624 0 24 5.376 24 12.009c0 3.64-1.62 6.903-4.18 9.105L2.887 4.18ZM1.817 5.626l16.556 16.556c-.524.33-1.075.62-1.65.866L.951 7.277c.247-.575.537-1.126.866-1.65ZM.322 9.163l14.515 14.515c-.71.172-1.443.282-2.195.322L0 11.358a12 12 0 0 1 .322-2.195Zm-.17 4.862 9.823 9.824a12.02 12.02 0 0 1-9.824-9.824Z"/>'),
    github: () => mark(16, globalThis.BoardUI.GITHUB_PATH),
    none: () => mark(24, '<path d="M6 12h12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>'),
  };
  const ROWS = [
    ['linear', 'Linear', 'Each task gets a Linear issue in a team and project.'],
    ['github', 'GitHub issues', 'Each task opens an issue in this board’s repo.'],
    ['none', 'None', 'Board tasks only, no external ticket.'],
  ];
  // linear: Hub's /_hub/api/linear answer, else loadLinear() fetches it once Linear is the source. Linear is picked only
  // while Hub's key works; tapping it without one opens Hub's key modal over the page (linear-key.js,
  // docs/adr/2026-11-02-1712-a-board-picks-linear-only-while-hubs-key-works.md). A New board's "New project…" reads as
  // new_project, which the hub creates on Start; Board Settings creates it with createProject. change(value, valid,
  // {loaded, typing}) follows each change: loaded when only Linear's lists arrived, typing while a text field is being typed in.
  // GitHub issues needs repo(), the board's GitHub owner/name: without one, as on a board whose repo is another git
  // remote, its row can't be picked and says why (docs/adr/2026-11-02-1850-a-board-can-work-on-any-git-remote.md).
  // With keyState(), Hub's /_hub/api/settings `linear`, as Board Settings passes it, a status word above the list reads
  // its live state (docs/adr/2026-11-04-0227-every-new-card-gets-a-ticket-in-the-boards-current-source.md).
  // The first loadLinear(draw) and keyState(draw) may draw a saved answer, and the live one, before they resolve with the
  // live one; a later read passes no draw. set(value) redraws the picker for another value, as Board Settings' live answer
  // ([Board Settings draws its saved answers, then the live ones](../../docs/adr/2026-12-18-1215-board-settings-draws-its-saved-answers-then-the-live-ones.md)).
  /**
   * @param {any} root
   * @param {Record<string, any>} [options]
   */
  function ticketsControl(root, { value = { source: 'none' }, repo = () => '', title = () => '', linear = null, loadLinear, isNew = false, change = () => {}, createProject, keyState } = {}) {
    const BoardUI = globalThis.BoardUI;
    const { esc } = BoardUI;
    /** @type {any} */
    let draft = { ...value };
    let creating = false, createError = '', destroyed = false, asking = false;
    /** @type {any} */
    let key = null;
    const works = () => Boolean(linear?.set && !linear.refused);
    const keyWorks = () => Boolean(key?.set && !key.refused);
    const keyWord = () => (keyWorks() ? 'linear key saved' : key.refused ? 'Linear refused the key' : 'no Linear key');
    const statusWord = () => (draft.source === 'linear' && keyWorks() ? 'linear · connected' : `${draft.source} · ${keyWord()}`);
    function status() {
      if (!key) return '';
      const on = draft.source === 'linear' && keyWorks();
      return `<div class="tk-status${on ? ' on' : ''}" data-tk-status role="status">${BoardUI.iconText('dot', on ? 'green' : 'grey', statusWord())}</div>`;
    }
    async function load(draw) {
      linear = { loading: true };
      render();
      linear = await loadLinear(draw).catch((e) => ({ set: true, error: e.message || 'Is the host awake?' }));
    }
    const workspace = () => linear?.url_key ?? linear?.workspace ?? draft.workspace;
    const newName = () => (draft.newName ?? title()).trim();
    const ready = () => works() && !linear.error;
    const read = () => draft.source === 'none' ? { source: 'none' }
      : draft.source === 'github' ? { source: 'github', ...(draft.account ? { account: draft.account } : {}) }
      : !ready() ? { source: 'linear', workspace: draft.workspace, team: draft.team, project: draft.project }
      : draft.project === '__new' && isNew ? { source: 'linear', workspace: workspace(), team: draft.team, new_project: newName() }
      : { source: 'linear', workspace: workspace(), team: draft.team, project: draft.project };
    const valid = () => draft.source === 'none' ? true
      : draft.source === 'github' ? Boolean(repo())
      : Boolean(ready() && draft.team && draft.project && (draft.project !== '__new' || (isNew && newName())));
    const pickDefaults = () => {
      // A drawn list may be a saved one, which can lack the project the board is on.
      if (draft.source !== 'linear' || !ready() || linear.drawn) return;
      if (!linear.teams?.some((t) => t.key === draft.team)) draft.team = linear.teams?.[0]?.key;
      if (draft.project === '__new' || linear.projects?.some((p) => p.id === draft.project && p.team === draft.team)) return;
      draft.project = isNew ? '__new' : linear.projects?.find((p) => p.team === draft.team)?.id;
    };
    // A board already on Linear whose Hub key is missing or refused keeps its source and shows why.
    function needsKey() {
      const why = linear.refused ? 'Linear refused Hub’s key' : 'Hub has no Linear key';
      return `<p class="muted small" role="status">${why}, so this board can’t list Linear’s teams or create issues there.</p><p><button type="button" data-tk-key>Add Hub’s Linear key</button></p>`;
    }
    function linearDetail() {
      if (!linear || linear.loading) return '<p class="muted small" role="status">Loading Linear…</p>';
      if (!works()) return needsKey();
      if (linear.error) return `<p class="muted small" role="alert">Couldn’t list Linear’s teams: ${esc(linear.error)}</p>`;
      const project = linear.projects?.find((p) => p.id === draft.project);
      const team = esc(draft.team || '');
      const note = draft.project === '__new'
        ? (isNew ? `<p class="muted small">Start creates the project in the ${team} team on Linear.</p>` : `<p class="muted small">Creates the project in the ${team} team on Linear.</p>`)
        : `<p class="muted small">A task gets a ${team} issue in ${esc(project?.name || draft.project || '')}, in the ${esc(linear.workspace || workspace())} workspace from Hub’s key, when it goes ready to build. Its badge opens it in Linear.</p>`;
      return `<div class="tk-grid"><label class="tk-field"><span>Team</span><select data-tk="team">${(linear.teams || []).map((t) => `<option value="${esc(t.key)}"${t.key === draft.team ? ' selected' : ''}>${esc(t.key)} · ${esc(t.name)}</option>`).join('')}</select></label><label class="tk-field"><span>Project</span><select data-tk="project">${(linear.projects || []).filter((p) => p.team === draft.team).map((p) => `<option value="${esc(p.id)}"${p.id === draft.project ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}<option value="__new"${draft.project === '__new' ? ' selected' : ''}>New project…</option></select></label></div>${draft.project === '__new' ? `<div class="tk-new"><input data-tk="newName" value="${esc(draft.newName ?? title())}" aria-label="New Linear project name" placeholder="Project name" maxlength="80" autocomplete="off">${isNew ? '' : `<button type="button" data-tk-create${creating ? BoardUI.BUSY : ''}>Create</button>`}</div>` : ''}${createError ? `<p class="muted small" role="alert">${esc(createError)}</p>` : ''}${note}`;
    }
    // What a row holds under it: the picked source's detail, and on a repo off GitHub the GitHub row's reason, picked or not.
    function detail(source) {
      if (source === 'github' && !repo()) return `<p class="muted small" role="status">GitHub issues need a repo on GitHub, and ${isNew ? 'the repo chosen above' : 'this board’s repo'} isn’t on GitHub.</p>`;
      if (draft.source !== source) return '';
      if (source === 'none') return '<p class="muted small">Every task is numbered T-1, T-2… on this board, with no ticket. Its badge reads T-&lt;n&gt;.</p>';
      if (source === 'github') return `<div class="who tk-static"><span>Issues in ${esc(repo())}<span class="muted small sub">${isNew ? 'The repo chosen above' : 'The board’s repo, set above'}. A task opens an issue there${draft.account ? ` as gh account ${esc(draft.account)}` : ''} when it goes ready to build; its badge then reads #41.</span></span></div>`;
      return linearDetail();
    }
    function row([source, name, means]) {
      const off = source === 'github' && !repo();
      const body = detail(source);
      return `<div class="tk-item" data-tk-item="${source}"><button type="button" class="tk-row" data-tk-source="${source}" aria-pressed="${draft.source === source}"${off ? ' aria-disabled="true"' : ''}>${MARKS[source]()}<span class="tk-words"><b>${name}</b><span class="tk-means">${off ? 'Needs a repo on GitHub.' : means}</span></span><span class="tk-dot" aria-hidden="true"></span></button>${body && `<div class="tk-detail">${body}</div>`}</div>`;
    }
    let shown = '';
    function render() {
      const html = `${status()}<div class="tk-list" role="group" aria-label="External tickets">${ROWS.map(row).join('')}</div>`;
      if (html === shown) return;
      root.innerHTML = shown = html;
      if (draft.source === 'linear' && ready()) {
        root.querySelector('[data-tk="team"]').value = draft.team || '';
        root.querySelector('[data-tk="project"]').value = draft.project || '';
      }
    }
    const focusPicked = () => root.querySelector(`[data-tk-source="${draft.source}"]`).focus();
    // Linear is checked again on each tap until Hub's key works, so a key added elsewhere counts.
    async function pickLinear() {
      if (asking || linear?.loading) return;
      const before = draft.source;
      draft.source = 'linear';
      if (!ready()) await load();
      if (destroyed) return;
      if (!works()) {
        draft.source = before;
        render();
        asking = true;
        const added = await globalThis.LinearKey.open();
        asking = false;
        if (destroyed || !added) return;
        if (keyState) key = await keyState().catch(() => key);
        if (destroyed) return;
        draft.source = 'linear';
        await load();
        if (destroyed) return;
      }
      pickDefaults();
      render(); focusPicked(); change(read(), valid());
    }
    const click = async (e) => {
      if (e.target.closest('[data-tk-create]')) {
        const name = newName();
        if (!name || creating || !createProject) return;
        creating = true; createError = ''; render();
        try {
          const made = await createProject(draft.team, name);
          const byName = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
          linear.projects = [...(linear.projects || []), made].sort((a, b) => byName.compare(a.name, b.name));
          draft.project = made.id;
          delete draft.newName;
        } catch (error) { createError = error.message || 'Could not create the project.'; }
        creating = false;
        render(); change(read(), valid());
        return;
      }
      if (e.target.closest('[data-tk-key]')) { pickLinear(); return; }
      const button = e.target.closest('[data-tk-source]');
      if (!button || (button.dataset.tkSource === 'github' && !repo())) return;
      if (button.dataset.tkSource === 'linear') { pickLinear(); return; }
      draft.source = button.dataset.tkSource;
      render(); focusPicked(); change(read(), valid());
    };
    const input = (e) => {
      const field = e.target.dataset.tk;
      if (!field || (e.type === 'input' && e.target.tagName === 'SELECT')) return;
      draft[field] = e.target.value;
      if (field === 'team') draft.project = isNew ? '__new' : linear.projects?.find((p) => p.team === draft.team)?.id;
      if (field === 'team' || field === 'project') { createError = ''; render(); }
      change(read(), valid(), { typing: e.type === 'input' });
    };
    root.addEventListener('click', click);
    root.addEventListener('input', input);
    root.addEventListener('change', input);
    function start() {
      render();
      if (draft.source !== 'linear' || linear) return;
      const draw = (lists) => { if (destroyed) return; linear = { ...lists, drawn: true }; render(); };
      load(draw).then(() => { if (destroyed) return; pickDefaults(); render(); change(read(), valid(), { loaded: true }); });
    }
    start();
    // Without an answer there is no status word.
    const drawKey = (state) => { if (destroyed) return; key = state; render(); };
    if (keyState) keyState(drawKey).then(drawKey, () => {});
    return { read, valid, render, set(next) { draft = { ...next }; pickDefaults(); start(); }, nameChanged() {
        const field = root.querySelector('[data-tk="newName"]');
        if (field && draft.newName === undefined) field.value = title();
      },
      destroy() { destroyed = true; root.removeEventListener('click', click); root.removeEventListener('input', input); root.removeEventListener('change', input); } };
  }
  Object.assign(globalThis.BoardDialogs, { ticketsControl });
})();
