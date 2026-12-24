// Board Settings' Scripts (view-settings.js; docs/adr/2026-12-04-2345-onboarding-files-a-task-per-script-missing-from-both-homes.md,
// [Board Settings turns kickflip's copy of a script off](../../docs/adr/2026-12-16-1432-board-settings-turns-kickflips-copy-of-a-script-off.md)):
// each script is a code box for kickflip's copy, with a line naming the home that runs it. Save replaces kickflip's copy
// through POST api/scripts (board/script-homes.mjs); Delete, offered while the repo has its own, removes it so the repo's
// runs again. Where kickflip holds a copy, "Use kickflip’s copy" turns it off so the repo's runs, while main has the
// repo's; with none, it stays ticked and disabled, and Add to repo files the task that writes the repo's, whose open
// task a line links in its place. Add build target opens an empty box for build-<target>, which the server keeps once
// saved. An unsaved box marks #scriptsList [data-dirty].
(globalThis.BoardScripts ||= {}).mount = (B, { answers, buildTarget, showBuildTargets, scriptsChanged }) => {
  const { $, site } = B;
  const BoardUI = globalThis.BoardUI;
  const { esc } = BoardUI;
  const buildNameOf = (target) => (target ? `build-${target}` : 'build');
  let view = null;
  const drafts = new Map();
  // As the server's kickflipScripts sorts (shared/a-to-z.mjs).
  const order = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
  const savedText = (name) => view.scripts.find((s) => s.name === name)?.text ?? '';
  const isOff = (name) => view.off.includes(name);
  const repoPath = (name) => `<code>.kickflip/${esc(name)}</code>`;
  const names = () => {
    const added = [...drafts.keys()].filter((name) => !view.scripts.some((s) => s.name === name));
    const builds = [...view.scripts.map((s) => s.name), ...view.repo, ...added].filter((name) => name.startsWith('build-')).sort(order.compare);
    // A board with no release script, here or in the repo, has no box for one.
    const release = view.scripts.some((s) => s.name === 'release') || view.repo.includes('release') ? ['release'] : [];
    return ['build', ...new Set(builds), ...release, 'test'];
  };
  const homeLine = (name) => {
    const inRepo = view.repo.includes(name);
    if (savedText(name)) return !inRepo ? 'Runs kickflip’s copy. The repo has none.' : isOff(name) ? `Runs the repo’s ${repoPath(name)}.` : `Runs kickflip’s copy, over the repo’s ${repoPath(name)}.`;
    return inRepo ? `Runs the repo’s ${repoPath(name)}. A save here overrides it.` : 'None yet, in the repo or here.';
  };
  // The checkbox, and Delete or Add to repo, on a box where kickflip holds a copy.
  const own = (name) => {
    const inRepo = view.repo.includes(name);
    const check = `<label class="script-copy" for="own-${esc(name)}"><span class="toggle-slot"><span class="try-spin toggle-spin" aria-hidden="true"></span><input type="checkbox" class="toggle" id="own-${esc(name)}" data-script-own="${esc(name)}"${isOff(name) ? '' : ' checked'}${inRepo ? '' : ' disabled'}></span><span>Use kickflip’s copy</span></label>`;
    const button = inRepo ? `<button type="button" data-script-delete="${esc(name)}">Delete</button>` : view.to_repo[name] ? '' : `<button type="button" data-script-to-repo="${esc(name)}">Add to repo</button>`;
    return `<div class="script-own">${check}${button}</div>`;
  };
  const statusLine = (name) => {
    const filed = view.to_repo[name];
    if (filed) return `Filed <a href="#selectedCard=${encodeURIComponent(filed.key)}">${esc(filed.title)}</a>`;
    return view.back_on.includes(name) ? `Turned back on: main no longer has ${repoPath(name)}.` : '';
  };
  const markDirty = () => {
    const dirty = [...drafts].some(([name, text]) => text !== savedText(name));
    if (dirty) $('#scriptsList').setAttribute('data-dirty', ''); else $('#scriptsList').removeAttribute('data-dirty');
  };
  const show = () => {
    if (!view) return;
    $('#scriptsList').innerHTML = names().map((name) => {
      const held = Boolean(savedText(name));
      return `<div class="script-box"><label class="small" for="script-${esc(name)}"><code>${esc(name)}</code>
        <span class="muted small sub" data-script-home="${esc(name)}">${homeLine(name)}</span></label>
        <textarea id="script-${esc(name)}" rows="8" spellcheck="false" autocomplete="off" data-script="${esc(name)}"></textarea>
        <div class="row"><button type="button" data-script-save="${esc(name)}" disabled>Save</button>${held ? own(name) : ''}</div>
        ${held && !view.repo.includes(name) ? `<p class="muted small">On until the repo has ${repoPath(name)}.</p>` : ''}
        <p class="muted small" id="script-${esc(name)}Status" role="status">${statusLine(name)}</p></div>`;
    }).join('');
    for (const name of names()) {
      const text = drafts.get(name) ?? savedText(name);
      $(`[data-script="${name}"]`).value = text;
      $(`[data-script-save="${name}"]`).disabled = text === savedText(name);
    }
    markDirty();
  };
  const savedWords = (name) => (isOff(name) ? `Saved. kickflip’s copy is off, so the repo’s .kickflip/${name} still runs.`
    : name === 'release' ? 'Saved. The next release task’s land runs it.' : name === 'test' ? 'Saved. The next land runs it.'
      : name === buildNameOf(buildTarget()) ? 'Saved. Main rebuilds with it; each task takes it from its next build.' : 'Saved. Pick it under Build target to run it.');
  const url = site.url('api/scripts');
  answers.load(url, (body, ok) => {
    if (!ok) { $('#scriptsStatus').textContent = body.error || 'Could not read the scripts.'; return; }
    view = body;
    show();
    showBuildTargets();
  }, { holds: '#scriptsList, #scriptAdd' }).catch(() => { if (B.alive()) $('#scriptsStatus').textContent = 'Could not read the scripts. Is the host awake?'; });
  // POST api/scripts body, control waiting on it, then draws the answer once settle() has run. A save or a home's
  // change lists the build targets and Run release script's switch again, since both follow the scripts.
  const post = (control, body, settle = () => {}) => BoardUI.waitOn(control, (async () => {
    const out = await answers.send(url, body);
    if (!B.alive()) return;
    view = out;
    settle();
    show();
    showBuildTargets();
    scriptsChanged();
  })());
  const status = (name) => $(`[id="script-${name}Status"]`);
  B.on($('#scriptsList'), 'input', (e) => {
    const box = e.target.closest?.('textarea[data-script]');
    if (!box) return;
    const name = box.dataset.script;
    drafts.set(name, box.value);
    $(`[data-script-save="${name}"]`).disabled = box.value === savedText(name);
    markDirty();
  });
  // The checkbox spins until the answer is drawn, so it never shows its old face in between
  // (docs/adr/2026-11-05-0200-a-tap-spins-until-the-board-shows-its-change.md).
  B.on($('#scriptsList'), 'change', async (e) => {
    const toggle = e.target.closest?.('input[data-script-own]');
    if (!toggle) return;
    const name = toggle.dataset.scriptOwn;
    const on = toggle.checked;
    toggle.checked = !on;
    try { await post(toggle, { name, use_kickflip: on }); } catch (err) {
      if (B.alive()) status(name).textContent = err.message || 'Could not save. Is the host awake?';
    }
  });
  B.on($('#scriptsList'), 'click', async (e) => {
    const button = e.target.closest?.('[data-script-save], [data-script-delete], [data-script-to-repo]');
    if (!button) return;
    const { scriptSave, scriptDelete, scriptToRepo } = button.dataset;
    const name = scriptSave ?? scriptDelete ?? scriptToRepo;
    const text = $(`[data-script="${name}"]`).value;
    const wasOff = isOff(name);
    try {
      if (scriptToRepo !== undefined) { await post(button, { name, to_repo: true }); return; }
      await post(button, scriptDelete !== undefined ? { name, delete: true } : { name, text }, () => {
        if (scriptDelete !== undefined || drafts.get(name) === text) drafts.delete(name);
      });
      if (!B.alive()) return;
      status(name).textContent = scriptDelete === undefined ? savedWords(name)
        : wasOff ? `Deleted. The repo’s .kickflip/${name} runs, as it did.` : `Deleted. The repo’s .kickflip/${name} runs again.`;
    } catch (err) {
      if (B.alive()) status(name).textContent = err.message || `Could not ${scriptSave !== undefined ? 'save' : scriptDelete !== undefined ? 'delete' : 'file the task'}. Is the host awake?`;
    }
  });
  B.on($('#scriptAdd'), 'submit', (e) => {
    e.preventDefault?.();
    const input = $('#scriptTarget');
    const target = input.value.trim();
    if (!/^[A-Za-z0-9][\w.-]{0,63}$/.test(target)) { $('#scriptAddStatus').textContent = 'A target is letters, digits, “.”, “_” or “-”.'; return; }
    $('#scriptAddStatus').textContent = '';
    input.value = '';
    const name = `build-${target}`;
    if (!names().includes(name)) drafts.set(name, '');
    show();
    $(`[data-script="${name}"]`).focus?.();
  });
  // → whether the board runs kickflip's copy of script name, false until the scripts are read
  return { runsKickflip: (name) => Boolean(view && savedText(name) && !isOff(name)) };
};
