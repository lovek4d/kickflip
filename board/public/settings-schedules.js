// Board Settings' Schedules (GET and POST api/schedules, board/schedules.mjs): the CLI adds them; here each is edited, its
// text and cadence sent by Save, or removed, and the answer redraws the list. An edit is a draft until Save, with Discard
// beside it (settings-edits.js), and a schedule with one opens in its edit. It wears the rules editor's rows.
//   BoardSchedules.html(list, rowOf)   each schedule's text, then its cadence, next fire, last task and a skipped fire;
//                                      rowOf(schedule) → its open edit {text, cadence, canSave, button, note}, or null
//   BoardSchedules.mount(B, {answers, edits, onWait})
globalThis.BoardSchedules = {
  /** @param {any[]} list @param {(schedule: any) => {text: string, cadence: string, canSave: boolean, button: string, note: string} | null} [rowOf] */
  html(list, rowOf = () => null) {
    const { esc } = globalThis.BoardUI;
    if (!list.length) return '<p class="muted small rule-empty">No schedules on this board yet.</p>';
    const when = (iso) => new Date(iso).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });
    return list.map((s) => {
      const row = rowOf(s);
      if (row) {
        return `<div class="rule editing" data-schedule="${esc(s.id)}"><textarea class="schedule-text" id="schedule-text-${esc(s.id)}" rows="3" aria-label="What it asks">${esc(row.text)}</textarea>
          <input class="schedule-cadence" id="schedule-cadence-${esc(s.id)}" value="${esc(row.cadence)}" aria-label="Cadence" placeholder="every 4h, or at 09:00 weekdays" autocomplete="off" spellcheck="false">
          <div class="rule-actions" role="group" aria-label="Schedule ${esc(s.id)}"><button type="button" class="primary" data-act="save"${row.canSave ? '' : ' disabled'}>Save</button><span class="edit-slot" data-edit-slot>${row.button}</span></div>
          <div class="muted small edit-note" data-edit-note role="status">${row.note}</div></div>`;
      }
      const meta = [esc(s.cadence), `next ${esc(when(s.due_at))}`,
        s.last ? `last <a href="#selectedCard=${encodeURIComponent(s.last)}">${esc(s.last_ref || s.last)}</a>` : 'not fired yet',
        s.skipped ? `skipped ${esc(when(s.skipped.at))}: its last task wasn’t Done` : ''].filter(Boolean);
      return `<div class="rule" data-schedule="${esc(s.id)}"><div class="rule-body"><div class="rule-text">${esc(s.text)}</div><div class="rule-meta">${meta.map((m) => `<span>${m}</span>`).join('')}</div></div>
        <div class="rule-actions"><button type="button" data-act="edit" aria-label="Edit schedule ${esc(s.id)}">Edit</button><button type="button" class="ghost" data-act="remove" aria-label="Remove schedule ${esc(s.id)}">✕</button></div></div>`;
    }).join('');
  },

  mount(B, { answers, edits, onWait }) {
    const { $, site } = B;
    const { changes } = globalThis.BoardUI;
    const url = site.url('api/schedules');
    const list = $('#schedules');
    const status = $('#schedulesStatus');
    let schedules = null;
    // The ids of the rows open for editing.
    const open = new Set();
    const nameOf = (id) => `${url} ${id}`;
    const drafts = edits.group('form:schedule:', { change: nameOf, draw: () => draw(), reread: () => answers.reread(url) });
    const isUnsaved = (s) => Object.entries(drafts.of(s.id).fields()).some(([field, value]) => value !== s[field]);
    const rowOf = (s) => {
      const edit = drafts.of(s.id);
      const unsaved = isUnsaved(s);
      // One discarded stays open on the saved text.
      if (unsaved || edit.undoing()) open.add(s.id);
      if (!open.has(s.id)) return null;
      return { text: s.text, cadence: s.cadence, ...edit.fields(), canSave: unsaved,
        button: edit.button(unsaved) || '<button type="button" data-act="cancel">Cancel</button>',
        note: edit.undoing() ? 'Discarded. The saved one is back; Undo brings your edit back.' : unsaved ? edit.unsavedWords(edit.tooLong() ? 'Too long to keep as a draft: until you save it, it is in this window only.' : '') : '' };
    };
    function draw() {
      if (!schedules) return;
      globalThis.BoardEdits.keepFocus(list, () => { list.innerHTML = globalThis.BoardSchedules.html(schedules, rowOf); });
      changes.draw();
    }
    // Save, the button beside it and the line under them, leaving the boxes alone.
    function touch(id) {
      const row = rowOf(schedules.find((s) => s.id === id));
      const at = list.querySelector(`[data-schedule="${id}"]`);
      at.querySelector('[data-act="save"]').disabled = !row.canSave;
      at.querySelector('[data-edit-slot]').innerHTML = row.button;
      at.querySelector('[data-edit-note]').innerHTML = row.note;
    }
    function send(body, act) {
      status.textContent = '';
      const edit = drafts.of(body.id);
      const sent = edit.fields();
      answers.save(url, body, { name: nameOf(body.id), at: `[data-schedule="${body.id}"] [data-act="${act}"]`, draft: edit.sent(), paint(answer) {
        if (answer) {
          schedules = answer.schedules;
          edit.saved(sent);
          open.delete(body.id);
          status.textContent = body.remove ? 'Removed.' : 'Saved.';
        }
        draw();
      } });
    }
    answers.load(url, (body) => { schedules = body.schedules; draw(); }, { onWait })
      .catch(() => { list.innerHTML = '<p class="muted">Offline. Is the host awake?</p>'; });
    B.on(list, 'input', (e) => {
      const row = e.target.closest?.('[data-schedule]');
      if (!row) return;
      const saved = schedules.find((s) => s.id === row.dataset.schedule);
      const field = e.target.classList.contains('schedule-text') ? 'text' : 'cadence';
      status.textContent = '';
      drafts.of(saved.id).set({ [field]: e.target.value === saved[field] ? null : e.target.value });
      touch(saved.id);
    });
    B.on(list, 'click', (e) => {
      const button = e.target.closest?.('button[data-act]');
      if (!button) return;
      const { schedule: id } = button.closest('[data-schedule]').dataset;
      const { act } = button.dataset;
      if (act === 'edit' || act === 'cancel') {
        if (act === 'edit') open.add(id); else open.delete(id);
        status.textContent = '';
        draw();
      } else if (act === 'remove') send({ id, remove: true }, act);
      else {
        // The edited fields alone, so one made over an old copy leaves the other as another device set it.
        send({ id, ...drafts.of(id).fields() }, act);
        // Discard waits while the save's first try is out.
        touch(id);
      }
    });
  },
};
