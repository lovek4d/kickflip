// HubReviewers: Hub settings › Reviewers, the hub's reviewer list that every board's Board settings ticks from
// ([Each hub keeps one reviewer list that boards pick from](../../docs/adr/2026-12-17-1337-each-hub-keeps-one-reviewer-list-that-boards-pick-from.md)).
// A row per person, from the settings data's reviewers (hub/reviewer-routes.mjs reviewersView): their name, Slack
// person and GitHub login, the boards that pick them and the tasks they were added to, with Edit and Remove. Below, Add reviewer. One form is open
// at a time, Add reviewer's or an edited row's in its place, each with a name, a Slack person and a GitHub login, which
// Add or Save sends once it has a name and either of the others. The Slack person is found by name: Search asks Claude's
// Slack connector (POST /_hub/settings/reviewer-search) and a tap on a result picks them; "Type the member ID
// instead", or a connector that can't be reached, shows a member ID field instead. The GitHub login is typed or found:
// Search GitHub (POST /_hub/settings/reviewer-search-github) lists the people near the boards, then all of GitHub, and the
// hub confirms a typed login exists when the form saves. Each
// change posts to /_hub/settings/reviewers; Remove of someone on a board or a task first confirms, naming each. What a
// form holds that isn't saved is a draft on the hub, Add reviewer's one and each person's edit their own (form-drafts.js),
// so Cancel and closing keep it.
(function () {
  // The page's other scripts: ui-hub.js's HubUI and dialogs.js's BoardDialogs.
  const page = /** @type {any} */ (globalThis);
  const slackWords = (r) => (r.slack_user ? `Slack ${r.slack_user}` : 'No Slack person');
  const gitWords = (r) => (r.github ? `GitHub ${r.github}` : 'No GitHub login');
  const plural = (n) => `${n} reviewer${n === 1 ? '' : 's'}`;
  // The Reviewers row's summary: a count, never a cut list.
  const summary = (reviewers) => (reviewers.length ? plural(reviewers.length) : 'No reviewers yet');

  async function post(url, body) {
    const r = await globalThis.BoardUI.hubChange(url, { headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const out = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, out };
  }

  // Draws reviewers into root; saved(reviewers) gets the list each change answers with.
  // → {set(reviewers): newer data, ignored while a form is typed in or a change is out; destroy()}
  function mount(root, { reviewers, saved = (_list) => {} }) {
    const { esc } = page.HubUI;
    let list = reviewers;
    let destroyed = false;
    let busy = false;
    // The open form: {id: an entry's id or 'new', name, slack_user, slack_name, github, typed, search}, search being
    // {query, state: 'waiting' | 'found' | 'none' | 'failed', members, error}, or null when no search was asked.
    let form;
    let flash = '';
    // The open form's draft, and the fields it starts from without one: blank, or the reviewer's own.
    const { formDrafts } = page.BoardUI;
    let draft = null;
    let base;
    const KEPT = ['name', 'slack_user', 'slack_name', 'github', 'typed'];
    // Opens the form of a reviewer, or Add reviewer's for 'new', with what its draft holds over its fields.
    function openForm(id) {
      const r = list.find((x) => x.id === id);
      base = { id: r ? id : 'new', name: r?.name ?? '', slack_user: r?.slack_user ?? '', slack_name: r?.name ?? '', github: r?.github ?? '', typed: false };
      draft?.close();
      draft = formDrafts.open(formDrafts.HUB, `form:reviewer:${base.id}`, fromDraft);
      form = { ...base, search: null };
      fromDraft(Object.keys(draft.fields()));
    }
    // Puts the draft's fields of names in the form, and the page redraws it with the focus kept.
    function fromDraft(names) {
      const fields = draft.fields();
      for (const name of KEPT) if (names.includes(name)) form[name] = fields[name] ?? base[name];
      if (names.includes('query')) form.search = fields.query === undefined ? null : { query: fields.query };
      const focused = root.contains(document.activeElement) ? /** @type {HTMLElement} */ (document.activeElement).dataset?.field : null;
      paint();
      if (focused) root.querySelector(`[data-field="${focused}"]`)?.focus({ preventScroll: true });
    }
    // Keeps each field that isn't as the form started, and lets Add or Save go once the form is ready.
    function changed() {
      for (const name of KEPT) draft.set(name, form[name] === base[name] ? null : form[name]);
      draft.set('query', form.search?.query || null);
      const go = root.querySelector('[data-go]');
      if (go) go.disabled = !ready() || busy;
    }

    const ready = () => Boolean(form.name.trim()) && Boolean(form.slack_user.trim() || form.github.trim());
    function slackSlot() {
      if (form.typed) {
        return `<label>Slack member ID<input data-field="slack_user" value="${esc(form.slack_user)}" placeholder="Slack member ID (U…)" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>
          <p class="note">From their Slack profile’s ⋮ › Copy member ID. <button type="button" class="btn quiet" data-search-again>Search Slack by name</button></p>`;
      }
      if (form.slack_user) {
        return `<div class="rv-picked"><span>${esc(form.slack_name || form.name)} · Slack ${esc(form.slack_user)}</span><button type="button" class="ghost" data-unpick aria-label="Choose someone else">✕</button></div>`;
      }
      const s = form.search;
      const results = !s?.state ? ''
        : s.state === 'waiting' ? `<div class="login-wait" role="status">${page.BoardUI.iconText('spinner', 'orange', '')}<span>Asking Claude’s Slack connector for “${esc(s.query)}”… this can take a while.</span></div>`
        : s.state === 'failed' ? `<p class="note" role="status">${esc(s.error)} Type their member ID instead.</p>`
        : s.state === 'none' ? `<p class="note" role="status">No one in Slack matches “${esc(s.query)}”. Try their full name, or type their member ID instead.</p>`
        : `<div class="group rv-results">${s.members.map((m) => `<button type="button" class="row" data-found="${esc(m.id)}" data-found-name="${esc(m.name)}"><span class="text"><span class="title">${esc(m.name)}</span><span class="sub">${m.handle ? `@${esc(m.handle)} · ` : ''}${esc(m.id)}</span></span></button>`).join('')}</div>`;
      return `<label>Search Slack by name<span class="rv-with-btn"><input data-field="query" value="${esc(s?.query ?? '')}" placeholder="Slack name" autocomplete="off"><button type="button" class="btn quiet" data-find${s?.state === 'waiting' ? ' disabled' : ''}>Search</button></span></label>
        <div data-results>${results}</div><p class="note"><button type="button" class="btn quiet" data-type-id>Type the member ID instead</button></p>`;
    }
    // The GitHub search's answer: the nearby people first, then the rest of GitHub, each a tap that fills the login.
    function githubResults() {
      const g = form.gh;
      if (!g) return '';
      if (g.state === 'waiting') return `<div class="login-wait" role="status">${page.BoardUI.iconText('spinner', 'orange', '')}<span>Searching GitHub for “${esc(g.query)}”…</span></div>`;
      if (g.state === 'failed') return `<p class="note" role="status">${esc(g.error)}</p>`;
      const row = (p) => `<button type="button" class="row" data-gh-pick="${esc(p.login)}"><span class="text"><span class="title">${esc(p.login)}</span><span class="sub">${p.nearby ? 'Near your boards' : 'On GitHub'}</span></span></button>`;
      return `${g.error ? `<p class="note" role="status">${esc(g.error)}</p>` : ''}${g.people.length ? `<div class="group rv-results">${g.people.map(row).join('')}</div>` : `<p class="note" role="status">No one on GitHub matches “${esc(g.query)}”.</p>`}`;
    }
    const formHtml = () => `<form class="rv-fields" data-form>
      <label>Name<input data-field="name" value="${esc(form.name)}" placeholder="Their name" autocomplete="off"></label>
      <div data-slack>${slackSlot()}</div>
      <label>GitHub login<span class="rv-with-btn"><input data-field="github" value="${esc(form.github)}" placeholder="GitHub login" autocomplete="off" autocapitalize="off" spellcheck="false"><button type="button" class="btn quiet" data-find-github>Search GitHub</button></span></label>
      <div data-github-results>${githubResults()}</div>
      <p class="note">Slack and GitHub are separate: fill in either or both. Search GitHub lists people near your boards first, then all of GitHub; a login you type is checked when you save.</p>
      <div class="rv-end">${form.id === 'new' ? '' : '<button type="button" class="btn quiet" data-cancel>Cancel</button>'}<button type="submit" class="btn" data-go${ready() && !busy ? '' : ' disabled'}>${form.id === 'new' ? 'Add reviewer' : 'Save'}</button></div></form>`;

    const rowHtml = (r) => (form.id === r.id ? `<div class="block">${formHtml()}</div>` : `<div class="row"><span class="body"><span class="text"><span class="title">${esc(r.name)}</span><span class="sub">${esc(slackWords(r))}</span><span class="sub">${esc(gitWords(r))}</span>`
      + `<span class="sub">${r.boards.length ? `Picked by ${esc(r.boards.join(', '))}` : 'No board picks them yet'}</span>${r.cards.length ? `<span class="sub">Added to ${esc(r.cards.join(', '))}</span>` : ''}</span></span>`
      + `<button type="button" class="btn quiet" data-edit="${esc(r.id)}"${form.id === 'new' ? '' : ' disabled'}>Edit</button><button type="button" class="btn quiet danger" data-remove="${esc(r.id)}" aria-label="Remove ${esc(r.name)}"${busy ? ' disabled' : ''}>Remove</button></div>`);

    function paint() {
      root.innerHTML = `${list.length ? `<div class="group">${list.map(rowHtml).join('')}</div>` : '<p class="note">No reviewers yet. Add one below, then tick them in a board’s settings.</p>'}
        <p class="note" role="status" data-flash>${esc(flash)}</p>${form.id === 'new' ? `<h2 class="label">Add reviewer</h2><div class="group"><div class="block">${formHtml()}</div></div>` : ''}`;
    }
    // A search's answer, or the picked person, redraws the Slack part alone, so the typed fields keep their focus.
    function paintSlack() {
      const slot = root.querySelector('[data-slack]');
      if (slot) slot.innerHTML = slackSlot();
      changed();
    }

    // Sends one change (changes.js), control pulsing until the hub has it, and says done once it does. The form's own
    // holds the form meanwhile, and empties it, its draft with it, once it is in.
    async function change(body, control, done) {
      const ofForm = !body.remove;
      if (ofForm) busy = true;
      const sent = page.BoardUI.changes.send({ url: '/_hub/settings/reviewers', name: `reviewer ${body.remove || body.edit?.id || 'new'}`, at: control, quiet: true, body, ...(ofForm ? { draft: draft.ref() } : {}) });
      paintSlack();
      let { ok, out, already, why, replaced } = await sent;
      if (replaced) return;
      if (ofForm) busy = false;
      if (already) out = await fetch('/_hub/api/reviewers', { cache: 'no-store' }).then((r) => r.json()).catch(() => ({ reviewers: list }));
      if (ok) { list = out.reviewers; saved(list); }
      if (destroyed) { if (why) page.BoardUI.changes.refusedToast(why); return; }
      flash = ok ? done : why;
      if (ok && (ofForm || form.id === body.remove)) openForm('new'); else paint();
    }

    async function find() {
      const query = (form.search?.query ?? '').trim() || form.name.trim();
      if (!query) { form.search = { query: '', state: 'failed', error: 'Type a name to search for.' }; paintSlack(); return; }
      form.search = { query, state: 'waiting' };
      paintSlack();
      let answer;
      try { answer = await post('/_hub/settings/reviewer-search', { name: query }); } catch { answer = { ok: false, out: { error: 'Could not search. Is the host awake?' } }; }
      if (destroyed || form.search?.query !== query) return;
      const { ok, out } = answer;
      if (!ok) form.search = { query, state: 'failed', error: out.error || 'Could not search.' };
      else if (out.unreachable) { form.typed = true; flash = `${out.unreachable}: type their Slack member ID.`; paint(); changed(); return; }
      else form.search = out.members.length ? { query, state: 'found', members: out.members } : { query, state: 'none' };
      paintSlack();
    }

    // Searches GitHub for what is typed in the login field, else the name; the answer redraws its results alone.
    async function findGithub() {
      const query = form.github.trim() || form.name.trim();
      const show = () => { const slot = root.querySelector('[data-github-results]'); if (slot) slot.innerHTML = githubResults(); };
      if (!query) { form.gh = { query: '', state: 'failed', error: 'Type a name or login to search for.' }; return show(); }
      form.gh = { query, state: 'waiting' };
      show();
      let answer;
      try { answer = await post('/_hub/settings/reviewer-search-github', { name: query }); } catch { answer = { ok: false, out: { error: 'Could not search. Is the host awake?' } }; }
      if (destroyed || form.gh?.query !== query) return;
      form.gh = answer.ok ? { query, state: 'found', people: answer.out.people, error: answer.out.error } : { query, state: 'failed', error: answer.out.error || 'Could not search.' };
      show();
    }

    function onInput(e) {
      const key = e.target.dataset?.field;
      if (!key) return;
      if (key === 'query') form.search = { ...(form.search || {}), query: e.target.value };
      else form[key] = key === 'slack_user' ? e.target.value.toUpperCase() : e.target.value;
      changed();
    }
    function onKey(e) {
      if (e.key === 'Enter' && e.target.dataset?.field === 'query') { e.preventDefault(); find(); }
    }
    function onSubmit(e) {
      e.preventDefault();
      if (!ready() || busy) return;
      const fields = { name: form.name.trim(), slack_user: form.slack_user.trim(), github: form.github.trim() };
      if (form.id === 'new') change({ add: fields }, '[data-go]', `Added ${fields.name}. Tick them in a board’s settings.`);
      else change({ edit: { id: form.id, ...fields } }, '[data-go]', `Saved ${fields.name}.`);
    }
    async function onClick(e) {
      const at = (sel) => e.target.closest(sel);
      if (at('[data-find]')) return find();
      if (at('[data-find-github]')) return findGithub();
      const login = at('[data-gh-pick]');
      if (login) {
        form.github = login.dataset.ghPick;
        form.gh = null;
        const field = root.querySelector('[data-field="github"]');
        if (field) field.value = form.github;
        root.querySelector('[data-github-results]').innerHTML = '';
        changed();
        return;
      }
      const hit = at('[data-found]');
      if (hit) {
        form.slack_user = hit.dataset.found;
        form.slack_name = hit.dataset.foundName;
        if (!form.name.trim()) { form.name = hit.dataset.foundName; const name = root.querySelector('[data-field="name"]'); if (name) name.value = form.name; }
        return paintSlack();
      }
      if (at('[data-unpick]')) { form.slack_user = ''; form.slack_name = ''; return paintSlack(); }
      if (at('[data-type-id]')) { form.typed = true; return paintSlack(); }
      if (at('[data-search-again]')) { form.typed = false; form.slack_user = ''; return paintSlack(); }
      if (at('[data-cancel]')) { flash = ''; return openForm('new'); }
      const edit = at('[data-edit]');
      if (edit) { flash = ''; return openForm(edit.dataset.edit); }
      const gone = at('[data-remove]');
      if (gone) {
        const r = list.find((x) => x.id === gone.dataset.remove);
        const places = [...r.boards, ...r.cards];
        if (places.length) {
          const one = r.boards.length === 1;
          const parts = [`Remove ${r.name} from this hub’s reviewers?`];
          if (r.boards.length) parts.push(`${one ? 'This board picks them and drops them too' : 'These boards pick them and drop them too'}:\n${r.boards.join('\n')}`);
          if (r.cards.length) parts.push(`${r.cards.length === 1 ? 'They were added to this task, which drops them too' : 'They were added to these tasks, which drop them too'}:\n${r.cards.join('\n')}`);
          parts.push(r.cards.length ? 'They stop getting PR links and the digest from each.' : `${one ? 'That board stops' : 'Those boards stop'} sending them PR links and the digest.`);
          if (!(await page.BoardDialogs.confirm(parts.join('\n\n'), { ok: 'Remove' })) || destroyed) return;
        }
        return change({ remove: r.id, confirmed: places.length > 0 }, `[data-remove="${r.id}"]`, places.length ? `Removed ${r.name} from the hub and ${places.join(', ')}.` : `Removed ${r.name}.`);
      }
    }
    root.addEventListener('input', onInput);
    root.addEventListener('keydown', onKey);
    root.addEventListener('submit', onSubmit);
    root.addEventListener('click', onClick);
    openForm('new');
    formDrafts.load(formDrafts.HUB);
    return {
      set(next) { if (!busy && form.id === 'new' && !root.contains(document.activeElement)) { list = next; paint(); } },
      destroy() {
        destroyed = true;
        draft.close();
        root.removeEventListener('input', onInput);
        root.removeEventListener('keydown', onKey);
        root.removeEventListener('submit', onSubmit);
        root.removeEventListener('click', onClick);
      },
    };
  }

  globalThis.HubReviewers = { mount, summary };
})();
