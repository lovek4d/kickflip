// Board Settings' Scripts row and the Scripts page it opens ([Board Settings opens the scripts on a page of their
// own](../../docs/adr/2026-12-24-1210-board-settings-opens-the-scripts-on-a-page-of-their-own.md)): the list of scripts
// beside the editor, above it on a phone. The row names the scripts and counts those missing from both homes. Every
// script's box is drawn and the picked one shows, so an edit, its caret and a save under way stay as the owner moves
// between scripts. Save replaces kickflip's copy through POST api/scripts (board/script-homes.mjs); Delete, offered
// while the repo has its own, removes it so the repo's runs again. Where kickflip holds a copy, "Use kickflip’s copy"
// turns it off so the repo's runs, while main has the repo's; with none, it stays ticked and disabled, and Add to repo
// files the task that writes the repo's, whose open task a line links in its place. A script that runs from the repo
// shows the repo's text, read only, and Make a copy for kickflip opens a box that starts from it. Add build target
// opens an empty box for build-<target>, which the server keeps once saved. An unsaved box marks #scriptsList
// [data-dirty], and every way off the page asks first, then drops the edits.
(globalThis.BoardScripts ||= {}).markup = () => `<dialog class="settings-modal scripts-page" id="scriptsPage" aria-labelledby="scriptsTitle">${globalThis.BoardUI.sheetHead({ id: 'scriptsTitle', title: 'Scripts', back: 'data-scripts-back', backLabel: 'Back to Board settings', close: 'data-scripts-close', label: 'Close Scripts and Board settings', focus: true })}
<div class="set settings-body">
  <p class="muted small">Each script runs from the repo’s <code>.kickflip/</code>, from each task’s branch, unless kickflip keeps its own copy here: one copy for every board on the repo, their tasks and main, which overrides the repo’s while Use kickflip’s copy is ticked. Build target, in Board settings, picks which build runs.</p>
  <div class="scripts-cols">
    <div class="scripts-pick"><div id="scriptRows" role="group" aria-label="Scripts"></div>
      <form id="scriptAdd" class="script-add"><label class="muted small" for="scriptTarget">build-</label><input id="scriptTarget" placeholder="target" autocomplete="off" spellcheck="false"><button type="submit">Add build target</button></form>
      <p class="muted small" id="scriptAddStatus" role="status"></p></div>
    <div id="scriptsList"></div>
  </div>
</div></dialog>`;

globalThis.BoardScripts.mount = (B, { answers, buildTarget, showBuildTargets, scriptsChanged, closeSettings }) => {
  const { $, site } = B;
  const BoardUI = globalThis.BoardUI;
  const { esc, iconText } = BoardUI;
  const page = $('#scriptsPage');
  const list = $('#scriptsList');
  const buildNameOf = (target) => (target ? `build-${target}` : 'build');
  let view = null;
  // The script whose box shows.
  let picked = 'build';
  const drafts = new Map();
  // As the server's kickflipScripts sorts (shared/a-to-z.mjs).
  const order = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
  const savedText = (name) => view.scripts.find((s) => s.name === name)?.text ?? '';
  const isOff = (name) => view.off.includes(name);
  const inRepo = (name) => view.repo.includes(name);
  const runsKickflip = (name) => Boolean(savedText(name)) && !isOff(name);
  const isMissing = (name) => !savedText(name) && !inRepo(name);
  const isUnsaved = (name) => drafts.has(name) && drafts.get(name) !== savedText(name);
  // Whether the script has a box to type in: kickflip holds a copy, the repo has none, or a copy is being made.
  const isEdited = (name) => Boolean(savedText(name)) || !inRepo(name) || drafts.has(name);
  const repoPath = (name) => `<code>.kickflip/${esc(name)}</code>`;
  const plainName = (name) => (name.startsWith('build-') ? `Build for ${name.slice(6)}` : name[0].toUpperCase() + name.slice(1));
  const names = () => {
    const added = [...drafts.keys()].filter((name) => !view.scripts.some((s) => s.name === name));
    const builds = [...view.scripts.map((s) => s.name), ...view.repo, ...added].filter((name) => name.startsWith('build-')).sort(order.compare);
    // A board with no release script, here or in the repo, has no box for one.
    const release = view.scripts.some((s) => s.name === 'release') || inRepo('release') ? ['release'] : [];
    return ['build', ...new Set(builds), ...release, 'test'];
  };
  // Beside a script a save or a Delete here can change: the other boards on the repo it changes too.
  const sharedLine = (name) => (view.shared.length && isEdited(name) ? ` Shared with ${esc(new Intl.ListFormat('en-GB').format(view.shared))}: a save or a delete here changes it there too.` : '');
  const homeLine = (name) => {
    if (savedText(name)) return !inRepo(name) ? 'Runs kickflip’s copy. The repo has none.' : isOff(name) ? `Runs the repo’s ${repoPath(name)}.` : `Runs kickflip’s copy, over the repo’s ${repoPath(name)}.`;
    if (!inRepo(name)) return 'None yet, in the repo or here.';
    return drafts.has(name) ? `Runs the repo’s ${repoPath(name)}. A save here overrides it.` : `Runs the repo’s ${repoPath(name)}, read only here.`;
  };
  // A list row's second line.
  const facts = (name) => [
    isMissing(name) ? iconText('dot', 'orange', 'Missing') : `<span>${runsKickflip(name) ? 'Runs kickflip’s copy' : 'Runs the repo’s'}</span>`,
    view.back_on.includes(name) ? '<span>Turned back on</span>' : '',
    view.to_repo[name] ? '<span>Task filed to add it to the repo</span>' : '',
    isUnsaved(name) ? iconText('dot', 'orange', 'Not saved') : '',
  ].join('');
  // The checkbox, and Delete or Add to repo, on a box where kickflip holds a copy.
  const own = (name) => {
    const check = `<label class="script-copy" for="own-${esc(name)}"><span class="toggle-slot"><span class="try-spin toggle-spin" aria-hidden="true"></span><input type="checkbox" class="toggle" id="own-${esc(name)}" data-script-own="${esc(name)}"${isOff(name) ? '' : ' checked'}${inRepo(name) ? '' : ' disabled'}></span><span>Use kickflip’s copy</span></label>`;
    const button = inRepo(name) ? `<button type="button" data-script-delete="${esc(name)}">Delete</button>` : view.to_repo[name] ? '' : `<button type="button" data-script-to-repo="${esc(name)}">Add to repo</button>`;
    return `<div class="script-own">${check}${button}</div>`;
  };
  const statusLine = (name) => {
    const filed = view.to_repo[name];
    if (filed) return `Filed <a href="#selectedCard=${encodeURIComponent(filed.key)}">${esc(filed.title)}</a>`;
    return view.back_on.includes(name) ? `Turned back on: main no longer has ${repoPath(name)}.` : '';
  };
  const repoText = (name) => {
    const text = view.repo_text[name];
    return text === undefined ? `<p class="muted small">Could not read the repo’s ${repoPath(name)}.</p>`
      : `<pre class="script-code" tabindex="0" role="region" aria-label="The repo’s ${esc(name)}, read only" data-script-repo="${esc(name)}">${esc(text)}</pre>`;
  };
  const editor = (name) => {
    const held = Boolean(savedText(name));
    return `<textarea class="script-code" id="script-${esc(name)}" aria-label="kickflip’s ${esc(name)}" spellcheck="false" autocomplete="off" data-script="${esc(name)}"></textarea>
        <div class="row"><button type="button" data-script-save="${esc(name)}" disabled>Save</button>${held ? own(name) : inRepo(name) ? `<button type="button" data-script-drop="${esc(name)}">Cancel</button>` : ''}</div>
        ${held && !inRepo(name) ? `<p class="muted small">On until the repo has ${repoPath(name)}.</p>` : ''}`;
  };
  const box = (name) => {
    const off = Boolean(savedText(name)) && isOff(name);
    const body = !isEdited(name) ? `${repoText(name)}<div class="row"><button type="button" data-script-copy="${esc(name)}">Make a copy for kickflip</button></div>`
      : off ? `<p class="muted small">The repo’s, read only:</p>${repoText(name)}<p class="muted small">kickflip’s copy, off:</p>${editor(name)}` : editor(name);
    return `<div class="script-box${off ? ' both' : ''}" data-script-box="${esc(name)}"><h3>${esc(plainName(name))} <code class="muted small">${esc(name)}</code></h3>
        <p class="muted small" data-script-home="${esc(name)}">${homeLine(name)}${sharedLine(name)}</p>
        ${body}
        <p class="muted small" id="script-${esc(name)}Status" role="status">${statusLine(name)}</p></div>`;
  };
  const isDirty = () => [...drafts.keys()].some(isUnsaved);
  const markDirty = () => list.toggleAttribute('data-dirty', isDirty());
  // Shows the picked script's box and marks its row.
  const showPicked = () => {
    for (const el of list.querySelectorAll('[data-script-box]')) el.hidden = el.dataset.scriptBox !== picked;
    for (const row of $('#scriptRows').querySelectorAll('[data-script-row]')) row.setAttribute('aria-current', String(row.dataset.scriptRow === picked));
  };
  const showRow = () => {
    const missing = names().filter(isMissing).length;
    $('#scriptsNames').innerHTML = [`<span>${names().map((name) => esc(plainName(name))).join(', ')}</span>`,
      missing ? iconText('dot', 'orange', `${missing} missing`) : '',
      view.back_on.length ? `<span>Turned back on: ${view.back_on.map((name) => esc(plainName(name))).join(', ')}</span>` : ''].join('');
    $('#scriptsOpen').disabled = false;
  };
  const show = () => {
    if (!view) return;
    if (!names().includes(picked)) picked = 'build';
    // Drawing again keeps each box's scroll, and the focus on the box or row that had it.
    const scrolled = [...list.querySelectorAll('.script-code')].map((el) => [el.getAttribute('aria-label'), el.scrollTop]);
    const focused = page.contains(document.activeElement) ? document.activeElement.id : '';
    $('#scriptRows').innerHTML = names().map((name) => `<button type="button" class="who script-row" id="script-row-${esc(name)}" data-script-row="${esc(name)}"><span><span class="script-name">${esc(plainName(name))}</span><span class="muted small sub" data-script-facts="${esc(name)}">${facts(name)}</span></span></button>`).join('');
    list.innerHTML = names().map(box).join('');
    for (const name of names().filter(isEdited)) {
      const text = drafts.get(name) ?? savedText(name);
      $(`[data-script="${name}"]`).value = text;
      $(`[data-script-save="${name}"]`).disabled = text === savedText(name);
    }
    showPicked();
    for (const [label, top] of scrolled) { const el = list.querySelector(`[aria-label="${label}"]`); if (el) el.scrollTop = top; }
    if (focused) page.querySelector(`[id="${focused}"]`)?.focus({ preventScroll: true });
    markDirty();
    showRow();
  };
  const savedWords = (name) => (isOff(name) ? `Saved. kickflip’s copy is off, so the repo’s .kickflip/${name} still runs.`
    : name === 'release' ? 'Saved. The next release task’s merge runs it.' : name === 'test' ? 'Saved. The next merge runs it.'
      : name === buildNameOf(buildTarget()) ? 'Saved. Main rebuilds with it; each task takes it from its next build.' : 'Saved. Pick it under Build target, in Board settings, to run it.');
  const url = site.url('api/scripts');
  answers.load(url, (body, ok) => {
    if (!ok) { $('#scriptsNames').textContent = body.error || 'Could not read the scripts.'; return; }
    view = body;
    show();
    showBuildTargets();
  }, { holds: '#scriptsList, #scriptAdd' }).catch(() => { if (B.alive()) $('#scriptsNames').textContent = 'Could not read the scripts. Is the host awake?'; });

  // Runs then once the edits may go: at once with none unsaved, else when the owner says to lose them.
  const leaving = (then) => {
    const leave = () => { drafts.clear(); $('#scriptAddStatus').textContent = ''; show(); then(); };
    if (!isDirty()) { leave(); return; }
    globalThis.BoardDialogs.confirm('Leave without saving? Your unsaved edits here will be lost.').then((yes) => { if (yes && B.alive()) leave(); });
  };
  const back = () => leaving(() => page.close());
  B.on($('#scriptsOpen'), 'click', () => BoardUI.openSheet(page, { centred: true }));
  B.on(page, 'cancel', (e) => { e.preventDefault(); back(); });
  B.on(page, 'click', (e) => {
    if (e.target.closest?.('[data-scripts-close]')) leaving(() => { page.close(); closeSettings(); });
    else if (e.target.closest?.('[data-scripts-back]') || (BoardUI.onBackdrop(e, page) && BoardUI.outsideBox(e, page))) back();
  });
  B.atUnmount(BoardUI.swipeToDismiss(page));
  B.atUnmount(() => page.close());

  B.on($('#scriptRows'), 'click', (e) => {
    const row = e.target.closest?.('[data-script-row]');
    if (!row) return;
    picked = row.dataset.scriptRow;
    showPicked();
    // Stacked, the editor is under the list (settings-scripts.css).
    if (matchMedia('(max-width: 699px)').matches) list.scrollIntoView({ block: 'start', behavior: 'smooth' });
  });

  // Sends body to api/scripts as a change on control, one per script and kind, showing value there meanwhile, then draws
  // the answer once settle() has run. A save or a home's change lists the build targets and Run release script's switch
  // again, since both follow the scripts.
  const post = (control, body, { value = undefined, settle = () => {} } = {}) => answers.save(url, body, {
    name: `${url} ${body.name} ${Object.keys(body)[1]}`, at: control, value,
    paint(answer) {
      if (!answer) { show(); return; }
      view = answer;
      settle();
      show();
      showBuildTargets();
      scriptsChanged();
    },
  });
  // The line under a script's box; none once leaving dropped an added target's box.
  const say = (name, text) => { const line = $(`[id="script-${name}Status"]`); if (line) line.textContent = text; };
  B.on(list, 'input', (e) => {
    const area = e.target.closest?.('textarea[data-script]');
    if (!area) return;
    const name = area.dataset.script;
    drafts.set(name, area.value);
    $(`[data-script-save="${name}"]`).disabled = !isUnsaved(name);
    $(`[data-script-facts="${name}"]`).innerHTML = facts(name);
    markDirty();
  });
  B.on(list, 'change', (e) => {
    const toggle = e.target.closest?.('input[data-script-own]');
    if (toggle) post(toggle, { name: toggle.dataset.scriptOwn, use_kickflip: toggle.checked }, { value: toggle.checked });
  });
  // Opens name's box holding text, unsaved, with the focus in it.
  const openBox = (name, text) => {
    drafts.set(name, text);
    picked = name;
    show();
    $(`[data-script="${name}"]`).focus?.();
  };
  B.on(list, 'click', async (e) => {
    const button = e.target.closest?.('[data-script-save], [data-script-delete], [data-script-to-repo], [data-script-copy], [data-script-drop]');
    if (!button) return;
    const { scriptSave, scriptDelete, scriptToRepo, scriptCopy, scriptDrop } = button.dataset;
    if (scriptCopy !== undefined) { openBox(scriptCopy, view.repo_text[scriptCopy] ?? ''); return; }
    if (scriptDrop !== undefined) { drafts.delete(scriptDrop); show(); return; }
    const name = scriptSave ?? scriptDelete ?? scriptToRepo;
    const text = $(`[data-script="${name}"]`).value;
    const wasOff = isOff(name);
    if (scriptToRepo !== undefined) { post(button, { name, to_repo: true }); return; }
    const { answer } = await post(button, scriptDelete !== undefined ? { name, delete: true } : { name, text }, { settle() {
      if (scriptDelete !== undefined || drafts.get(name) === text) drafts.delete(name);
    } });
    if (!answer || !B.alive()) return;
    say(name, scriptDelete === undefined ? savedWords(name)
      : wasOff ? `Deleted. The repo’s .kickflip/${name} runs, as it did.` : `Deleted. The repo’s .kickflip/${name} runs again.`);
  });
  // The target typed and not yet added (form-drafts.js).
  const input = $('#scriptTarget');
  const { formDrafts } = BoardUI;
  const targetDraft = formDrafts.open(site.root, 'form:build-target', () => fillTarget());
  const fillTarget = () => { input.value = targetDraft.fields().target ?? ''; };
  fillTarget();
  B.on(input, 'input', () => targetDraft.set('target', input.value.trim() ? input.value : null));
  B.atUnmount(() => targetDraft.close());
  B.on($('#scriptAdd'), 'submit', (e) => {
    e.preventDefault?.();
    const target = input.value.trim();
    if (!/^[A-Za-z0-9][\w.-]{0,63}$/.test(target)) { $('#scriptAddStatus').textContent = 'A target is letters, digits, “.”, “_” or “-”.'; return; }
    $('#scriptAddStatus').textContent = '';
    input.value = '';
    formDrafts.empty(targetDraft.ref());
    const name = `build-${target}`;
    if (!names().includes(name)) { openBox(name, ''); return; }
    picked = name;
    showPicked();
  });
  // → whether the board runs kickflip's copy of script name, false until the scripts are read
  return { runsKickflip: (name) => Boolean(view) && runsKickflip(name) };
};
