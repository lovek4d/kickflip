// The hub page's sheet for a Board defaults row, Builders, Agents or Orchestrators: its model, then a thinking level for
// each model, from a view of shared/model-views.mjs runsViews.
// [Agents have a model setting, and every run a thinking level](../../docs/adr/2026-12-26-0420-agents-have-a-model-setting-and-every-run-a-thinking-level.md)
(function () {
  const FAILED = 'Could not save. Is the host awake?';
  const SLOP = 8; // px: a press that travels this far is a drag
  const CLICK_MS = 400; // how long after a finger lifts its click may still come
  const LOWEST = 10, STEP = 8; // px: the first bar's height, and how much each next one adds

  const markup = () => `<dialog class="sheet runs-sheet" id="runsSheet" aria-labelledby="runsTitle"><div class="runs-body"><div class="grab" aria-hidden="true"></div><div class="runs-head"></div><div class="runs-content"></div><p class="runs-hidden runs-say" aria-live="polite"></p></div></dialog>`;

  const spoken = (level, value) => (value === level.none ? `${value}, Claude Code decides` : value);

  // A level as rising bars, the word in the space above the short ones: a group of toggle buttons over level.steps, at
  // most one pressed. level.none, no pick, fills every bar grey.
  /** @param {any} level @param {string} value */
  function bars(level, value) {
    const { esc } = globalThis.HubUI;
    const picked = level.steps.indexOf(value);
    const none = value === level.none;
    const said = `level-${level.model}-now`;
    const buttons = level.steps.map((/** @type {string} */ step, /** @type {number} */ i) => `<button type="button" id="level-${level.model}-${i}" class="${none || i <= picked ? 'in' : ''}" data-level="${esc(step)}" aria-label="${esc(step)}" aria-pressed="${i === picked}"><i style="height:${LOWEST + STEP * i}px"></i></button>`).join('');
    return `<div class="level-bars${none ? ' none' : ''}" role="group" aria-label="${esc(level.label)}" aria-describedby="${said}" data-drag="${esc(level.action)}"><span class="level-word" aria-hidden="true">${esc(value)}</span><span class="runs-hidden" id="${said}">${esc(spoken(level, value))}</span>${buttons}</div>`;
  }

  // A titled section of the sheet, which saves on its own: section is its save's (mount).
  /** @param {string} title @param {string} body @param {{state: string | null, error: string | null}} section */
  function sectionHtml(title, body, { state, error }, { unused = false, after = '' } = {}) {
    const { esc } = globalThis.HubUI;
    const word = state === 'saving' ? '<span class="runs-state" role="status">Saving…</span>' : state === 'saved' ? '<span class="runs-state saved" role="status">Saved</span>' : '';
    return `<section class="runs-section${unused ? ' unused' : ''}"><div class="runs-title"><h3>${esc(title)}</h3>${unused ? '<span class="runs-unused">Not in use now</span>' : ''}${word}</div>${body}`
      + `${state === 'failed' ? `<p class="runs-error" role="alert">${esc(error)}</p>` : ''}${after}</section>`;
  }

  // Runs the sheet over dialog, markup()'s. landed(out, action) takes the hub's answer to a save.
  // → {update(views): the newest answer's runsViews, open(name): shows that row's sheet}
  /** @param {any} B @param {any} dialog @param {{landed: (out: any, action: string) => void}} opts */
  function mount(B, dialog, { landed }) {
    const UI = globalThis.BoardUI;
    /** @type {Record<string, any>} */
    let views = {};
    /** @type {string | null} */
    let open = null;
    /** A finger on the bars. @type {any} */
    let drag = null;
    // Whether a drag has just ended, whose own click, if the browser sends one, is no tap.
    let dragged = false;
    // Each section by the route it saves to: saved is what the hub holds, pick what the owner last chose, shown while its
    // save is out, and state saving, saved, failed (with why, error) or null.
    /** @type {Map<string, {saved: string, pick: string, state: string | null, error: string | null, sending: boolean}>} */
    const sections = new Map();
    const at = (/** @type {string} */ action) => /** @type {any} */ (sections.get(action));
    const settled = (/** @type {string} */ action) => { const s = at(action); return s.state === 'saving' ? s.pick : s.saved; };
    const shown = (/** @type {string} */ action) => (drag?.action === action ? drag.value : settled(action));
    const settingsOf = (/** @type {any} */ view) => [view.model, ...view.levels];
    const levelOf = (/** @type {string} */ action) => views[/** @type {string} */ (open)].levels.find((/** @type {any} */ l) => l.action === action);

    function draw() {
      if (!open || !B.alive()) return;
      const { esc } = globalThis.HubUI;
      const { label, model, levels, hints, foot } = views[open];
      const lines = (/** @type {string[]} */ words) => words.map((w) => `<p class="runs-hint">${esc(w)}</p>`).join('');
      const running = shown(model.action);
      const choices = model.choices.map((/** @type {any} */ c) => `<button type="button" id="runs-model-${esc(c.value)}" data-model-pick="${esc(c.value)}" aria-pressed="${c.value === running}">${esc(c.label)}</button>`).join('');
      UI.setHTML(dialog.querySelector('.runs-head'), UI.sheetHead({ id: 'runsTitle', title: esc(label), close: 'data-runs-dismiss' }));
      UI.setHTML(dialog.querySelector('.runs-content'), sectionHtml('Model', `<div class="segments model-seg" role="group" aria-label="Model">${choices}</div>`, at(model.action), { after: lines(hints) })
        + levels.map((/** @type {any} */ l) => sectionHtml(l.label, bars(l, shown(l.action)), at(l.action), { unused: running !== 'auto' && running !== l.model })).join('')
        + `<div class="runs-foot">${lines(foot)}</div>`);
    }

    // → why the hub didn't take value, or null once it has
    async function post(/** @type {string} */ action, /** @type {string} */ value) {
      try {
        const r = await UI.hubChange(action, { headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ value }) });
        const out = await r.json().catch(() => null);
        if (!r.ok || !out) return out?.error || FAILED;
        at(action).saved = value;
        landed(out, action);
        return null;
      } catch { return FAILED; }
    }
    // A pick shows at once. A section has one save out at a time, and one that ends on an older pick sends the newest, so
    // the last tap wins. A failed save shows what the hub holds again, and says why: in the section, or in a toast once
    // its sheet has closed.
    async function save(/** @type {string} */ action, /** @type {string} */ value) {
      const section = at(action);
      if (settled(action) === value) return draw();
      const name = open;
      Object.assign(section, { pick: value, state: 'saving', error: null });
      draw();
      if (section.sending) return;
      section.sending = true;
      let sent, error;
      do {
        sent = section.pick;
        error = await post(action, sent);
      } while (section.pick !== sent);
      Object.assign(section, { sending: false, state: error ? 'failed' : 'saved', error });
      if (error && open !== name && B.alive()) B.toast(`${views[/** @type {string} */ (name)].label}: ${error}`);
      draw();
    }
    function pickLevel(/** @type {string} */ action, /** @type {string} */ value) {
      const level = levelOf(action);
      dialog.querySelector('.runs-say').textContent = `${level.label}: ${spoken(level, value)}`;
      save(action, value);
    }

    const stepAt = (/** @type {any} */ level, /** @type {any} */ el, /** @type {number} */ x) => {
      const box = el.getBoundingClientRect();
      return Math.min(level.steps.length - 1, Math.max(0, Math.floor(((x - box.left) / box.width) * level.steps.length)));
    };
    // A tap is the button's own click, from a finger, Space, Enter or a screen reader: it picks its bar, or drops the pick
    // when that is the picked one. A press that reaches another bar or travels SLOP is a drag: it shows the bar under the
    // finger, saves the one it ends on and never drops the pick. Only a drag captures the pointer, so a tap's click stays
    // on its button.
    B.on(dialog, 'pointerdown', (/** @type {any} */ e) => {
      const el = e.target.closest?.('[data-drag]');
      if (!el || drag || e.button !== 0) return;
      e.preventDefault();
      dragged = false;
      const level = levelOf(el.dataset.drag);
      const start = stepAt(level, el, e.clientX);
      drag = { action: level.action, level, el, id: e.pointerId, x: e.clientX, y: e.clientY, start, value: level.steps[start], moved: false };
      el.querySelectorAll('button')[start].focus({ preventScroll: true, focusVisible: false });
      draw();
    });
    B.on(dialog, 'pointermove', (/** @type {any} */ e) => {
      if (drag?.id !== e.pointerId) return;
      const step = stepAt(drag.level, drag.el, e.clientX);
      if (!drag.moved && (step !== drag.start || Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > SLOP)) {
        drag.moved = true;
        drag.el.setPointerCapture(e.pointerId);
      }
      drag.value = drag.level.steps[step];
      draw();
    });
    const lift = (/** @type {any} */ e) => {
      if (drag?.id !== e.pointerId) return;
      const { action, value, moved } = drag;
      drag = null;
      if (e.type === 'pointercancel') return draw();
      if (moved) { dragged = true; pickLevel(action, value); }
      // A tap keeps showing its bar until its click saves it.
      B.later(CLICK_MS, () => { if (!drag) dragged = false; draw(); });
    };
    B.on(globalThis, 'pointerup', lift);
    B.on(globalThis, 'pointercancel', lift);

    B.on(dialog, 'click', (/** @type {any} */ e) => {
      if (e.target.closest?.('[data-runs-dismiss]') || (UI.onBackdrop(e, dialog) && UI.outsideBox(e, dialog))) return UI.closeSheet(dialog);
      const button = e.target.closest?.('[data-level], [data-model-pick]');
      if (!button) return;
      if (button.dataset.modelPick) return save(views[/** @type {string} */ (open)].model.action, button.dataset.modelPick);
      // A key's click has no detail.
      if (dragged && e.detail) return;
      const { action, none } = levelOf(button.closest('[data-drag]').dataset.drag);
      pickLevel(action, settled(action) === button.dataset.level ? none : button.dataset.level);
    });
    B.on(dialog, 'close', () => {
      const row = B.root.querySelector(`[data-runs-open="${open}"]`);
      open = null;
      drag = null;
      // A save repaints the page's rows, so the one that opened the sheet may be gone. The focus is then on
      // the page's body, or still on the button in the closed sheet.
      const focused = document.activeElement;
      if (focused === document.body || dialog.contains(focused)) row?.focus({ preventScroll: true });
    });
    B.atUnmount(UI.swipeToDismiss(dialog));
    B.atUnmount(() => { if (dialog?.open) dialog.close(); });

    return {
      update(/** @type {Record<string, any>} */ next) {
        views = next;
        for (const { action, value } of Object.values(next).flatMap(settingsOf)) {
          if (sections.has(action)) at(action).saved = value;
          else sections.set(action, { saved: value, pick: value, state: null, error: null, sending: false });
        }
        draw();
      },
      open(/** @type {string} */ name) {
        open = name;
        for (const { action } of settingsOf(views[name])) if (at(action).state !== 'saving') at(action).state = null;
        draw();
        UI.openSheet(dialog);
      },
    };
  }

  globalThis.RunsSheet = { markup, mount };
})();
