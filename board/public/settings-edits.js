// [Board Settings keeps unsaved edits as drafts, with Discard beside Save](../../docs/adr/2026-12-29-1300-board-settings-keeps-unsaved-edits-with-discard-beside-save.md)
// Board Settings' edits that wait for Save (settings-scripts.js, settings-schedules.js, view-settings.js Reviewers), each
// one form's draft (form-drafts.js), so it outlives the page and follows the owner to every device. Discard acts at once
// and turns into Undo in its place for UNDO_MS, which a resting mouse or keyboard focus stops; the draft goes from the
// server once that has run out, or as the page goes.
//   BoardEdits.mount(B) → {group, finish}
//     group(prefix, {change, draw, reread}) → {of(name) → edit, names()}, the forms whose ids are prefix and a name, names()
//       those with something kept or an Undo showing. change(name) names its save (changes.js), and draw(name) redraws it:
//       another device changed it, its save is retrying, or it was discarded, brought back or let go. reread() draws what
//       the board holds, once Discard took back a save the board may have had
//     finish()  lets go of every discarded edit now
//   edit.fields()        {field: value} as kept, typed here first, none while discarded
//   edit.set(fields)     the owner's change, null for a field with nothing to keep; it ends an Undo, and draws nothing
//   edit.sent()          the draft its save confirms (changes.js draft)
//   edit.saved(fields)   the server took fields, as fields() gave them; what was typed since stays
//   edit.undoing(), edit.tooLong()   whether it is discarded and can still come back; whether it is past what a draft holds
//   edit.button(unsaved) Discard, while unsaved, or Undo, as HTML, else ''. Discard waits for a save's first try alone
//   edit.unsavedWords(then)  "Not saved", and when it was typed, for one not typed since Settings opened, or "retrying…"
//                        while its save is, and the sentence then, where given, as HTML
//   BoardEdits.keepFocus(root, draw)  runs draw(), leaving the focus, by its element's id, and its selection in root
// Load it after ui-card-links.js, form-drafts.js and changes.js.
(function () {
  const UNDO_MS = 3000;
  const TICK_MS = 100;
  // A second tap this soon is the end of a double tap on Discard.
  const DOUBLE_TAP_MS = 400;

  function keepFocus(root, draw) {
    const at = /** @type {HTMLTextAreaElement | null} */ (root.contains(document.activeElement) ? document.activeElement : null);
    const [id, from, to] = at ? [at.id, at.selectionStart, at.selectionEnd] : [];
    draw();
    const el = id && root.querySelector(`[id="${id}"]`);
    if (!el || el === document.activeElement) return;
    el.focus({ preventScroll: true });
    if (typeof from === 'number') el.setSelectionRange(from, to);
  }

  function mount(B) {
    const { formDrafts, changes, esc, time, iconText, undoIcon, ringOffset } = globalThis.BoardUI;
    const calm = matchMedia('(prefers-reduced-motion: reduce)');
    // By form id.
    const edits = new Map();
    const buttonOf = (id) => B.root.querySelector(`[id="edit-${id}"]`);
    // With reduced motion the ring steps once a second.
    const ringLeft = (left) => (calm.matches ? Math.ceil(left / 1000) * 1000 : Math.max(left, 0)) / UNDO_MS;

    function open(id, name, { change, draw, reread }) {
      let form = formDrafts.open(B.site.root, id, () => {});
      // What was typed here since it opened, which no other device's change takes the place of.
      let own = {};
      // {left, at} from Discard until it is let go.
      let discarded = null;
      const kept = () => ({ ...form.fields(), ...own });
      const reopen = () => { form.close(); form = formDrafts.open(B.site.root, id, () => {}); };
      const redraw = () => { if (B.alive()) draw(name); };
      const saveState = () => changes.of(change(name))?.state;
      let retrying = false;
      function letGo(keepalive = false) {
        discarded = null;
        own = {};
        formDrafts.empty(form.ref(), { keepalive });
        reopen();
      }
      const edit = {
        fields: () => (discarded ? {} : kept()),
        set(fields) {
          if (discarded) letGo();
          for (const [field, value] of Object.entries(fields)) {
            if (value === null) delete own[field]; else own[field] = value;
            form.set(field, value);
          }
          changes.forget(change(name));
        },
        sent: () => form.sent(),
        saved(fields) {
          for (const [field, value] of Object.entries(fields)) if (own[field] === value) delete own[field];
          reopen();
        },
        undoing: () => Boolean(discarded),
        tooLong: () => JSON.stringify(kept()).length > globalThis.BoardDraftBox.CAP,
        button(unsaved) {
          const at = `type="button" id="edit-${esc(id)}"`;
          if (discarded) return `<button ${at} class="undo" data-edit-undo="${esc(id)}" aria-label="Undo discarding"><span class="ring">${undoIcon(ringLeft(discarded.left))}</span>Undo</button>`;
          return unsaved ? `<button ${at} class="discard" data-edit-discard="${esc(id)}"${saveState() === 'sending' ? ' disabled' : ''}>Discard</button>` : '';
        },
        unsavedWords(then = '') {
          const words = changes.retryingWords(change(name));
          if (words) return `${words}${then && ` ${then}`}`;
          return `${iconText('dot', 'orange', 'Not saved')}${Object.keys(own).length ? '' : ` · draft from ${esc(time(form.changedAt()))}`}${then && `. ${then}`}`;
        },
        // Its save's first failed try shows Discard and "retrying…".
        heardSave() {
          const was = retrying;
          retrying = saveState() === 'retrying';
          if (retrying && !was) redraw();
        },
        discard() {
          discarded = { left: UNDO_MS, at: Date.now() };
          changes.forget(change(name));
          // The board may hold the save, its answer lost, so what it holds is read once no try is under way.
          if (saveState()) changes.takeBack(change(name), { letEnd: true }).then(reread);
          redraw();
          buttonOf(id)?.focus({ preventScroll: true });
          startClock();
        },
        undo() {
          if (Date.now() - discarded.at < DOUBLE_TAP_MS) return;
          discarded = null;
          redraw();
          buttonOf(id)?.focus({ preventScroll: true });
        },
        // Another device's newer change shows in place of the Undo.
        heard() { discarded = null; redraw(); },
        pass(ms) {
          const button = buttonOf(id);
          if (!button || !resting(button)) discarded.left -= ms;
          if (discarded.left <= 0) { letGo(); redraw(); } else if (button) button.querySelector('.undo-ring .left').style.strokeDashoffset = ringOffset(ringLeft(discarded.left));
        },
        finish(keepalive) { if (discarded) { letGo(keepalive); redraw(); } },
        close: () => form.close(),
      };
      return edit;
    }

    // A resting mouse or keyboard focus stops an Undo's time; a touch, which leaves its hover behind, doesn't.
    let mouse = false;
    B.on(B.root, 'pointerover', (e) => { mouse = e.pointerType === 'mouse'; });
    const resting = (button) => (mouse && button.matches(':hover')) || (document.documentElement.dataset.pointer === undefined && button.matches(':focus-visible'));
    let ticked = 0, ticking = false;
    function startClock() {
      if (ticking) return;
      ticking = true;
      ticked = Date.now();
      B.later(TICK_MS, tick);
    }
    function tick() {
      const passed = Date.now() - ticked;
      ticked += passed;
      for (const edit of edits.values()) if (edit.undoing()) edit.pass(passed);
      ticking = [...edits.values()].some((edit) => edit.undoing());
      if (ticking) B.later(TICK_MS, tick);
    }
    B.on(B.root, 'click', (e) => {
      const button = e.target.closest?.('[data-edit-discard], [data-edit-undo]');
      if (!button || button.disabled) return;
      const { editDiscard, editUndo } = button.dataset;
      if (editDiscard !== undefined) edits.get(editDiscard).discard(); else edits.get(editUndo).undo();
    });

    const groups = [];
    function group(prefix, how) {
      const of = (name) => {
        const id = prefix + name;
        if (!edits.has(id)) edits.set(id, open(id, name, how));
        return edits.get(id);
      };
      groups.push({ prefix, of });
      const names = () => {
        const ids = new Set([...formDrafts.ids(B.site.root), ...edits.keys()].filter((id) => id.startsWith(prefix)));
        return [...ids].map((id) => id.slice(prefix.length)).filter((name) => of(name).undoing() || Object.keys(of(name).fields()).length);
      };
      return { of, names };
    }
    B.own(formDrafts.watch(B.site.root, (id) => {
      const mine = groups.find(({ prefix }) => id.startsWith(prefix));
      mine?.of(id.slice(mine.prefix.length)).heard();
    }));
    B.own(changes.watch(() => { for (const edit of edits.values()) edit.heardSave(); }));
    const finish = (keepalive = false) => { for (const edit of edits.values()) edit.finish(keepalive); };
    globalThis.BoardDraftBox.onHide(B, () => finish(true));
    B.atUnmount(() => { for (const edit of edits.values()) edit.close(); });
    return { group, finish };
  }

  globalThis.BoardEdits = { UNDO_MS, mount, keepFocus };
})();
