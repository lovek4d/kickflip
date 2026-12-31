// docs/adr/2026-11-03-1722-every-text-box-attaches-through-attach-js.md
// Files attached to a composer: any element with data-composer="<id>" holding its text box in BoardUI.dropZone(), which
// puts BoardUI.attachButton() inside the box, and a [data-files] list. Picking files, dropping them on the composer, or pasting them into it
// uploads them at once to the api/upload of the site named by the nearest
// [data-site] around the composer (a board view's root, app.js), else of the page's own site (ClaudeSite). Pending
// files live in memory by site and composer id, so a page that rebuilds its markup calls paintAll() to show them
// again, and a board the app shell switches away from keeps its own. site defaults to the page's own below.
//   BoardAttach.files(id, site)  the uploaded files, ready for an event's data.files
//   BoardAttach.busy(id, site)   true while any upload is running
//   BoardAttach.clear(id, site)  takes the uploaded files out, after sending or for a draft's in their place; one not up
//                                yet stays
//   BoardAttach.settled(id, site) a promise, once no upload runs, of whether every file is up (none failed)
//   BoardAttach.restore(id, files, site) puts files back as chips, ahead of any not up yet: each an uploaded file, an
//                                image drawn from its upload on the site, or one as saved() has it
//   BoardAttach.resume(site)     uploads the files a reload left in the site's composers, once the page has their drafts
//   BoardAttach.onChange(fn)     fn(id) after each change, such as to repaint a New strip row; it returns the
//                                unsubscribe. Each composer painted also gets a bubbling attach-change event with detail {id}
// A New task's, a thread reply's and a question's answer's send takes its composer's files, uploads still running, into a
// box of its own, send:<send id> (docs/adr/2026-11-15-0040-a-new-tasks-media-shows-as-thumbnails-and-sends-atomically.md,
// docs/adr/2026-11-16-1030-a-thread-replys-and-an-answers-attachments-send-atomically-with-thumbnails.md):
//   BoardAttach.move(from, to, site)  moves every file, its upload with it, from one id to another, after any already there
//   BoardAttach.list(id, site)   the files as pendingFiles reads them, for a page that draws them itself
//   BoardAttach.retryFailed(id, site) uploads again every failed file a retry can change
//   BoardAttach.saved(id, site)  the files as JSON for a reload: an uploaded one as sent, with its upload id, one on its
//                                way {name, type, upload: <its upload id>}, by which restore reads it back from this
//                                device, one that can never go {name, type, error}, and one the device had no room for
//                                {name, type, lost: true}, which restore puts back as Lost in a reload
// A [data-uploads="<id>"] box's X removes its file as a composer's does.
// Load it after ui-snapshot.js.
window.BoardAttach = (function () {
  const LIMIT = 20 * 1024 * 1024;
  const OVER = 'Over 20 MB';
  const LOST = 'Lost in a reload';
  const state = new Map();
  const listeners = [];
  // By site and composer id, the resolves of settled() calls waiting for its uploads.
  const waiters = new Map();
  const running = (site, id) => list(site, id).some((p) => p.status === 'uploading');
  const allUp = (site, id) => !list(site, id).some((p) => p.status === 'error');
  let seq = 0;
  const own = () => ClaudeSite.root;
  const siteOf = (el) => el.closest('[data-site]')?.dataset.site || own();
  const keyOf = (site, id) => `${site}|${id}`;
  const list = (site, id) => state.get(keyOf(site, id)) || [];
  const composers = (site, id) => [...document.querySelectorAll(`[data-composer="${CSS.escape(id)}"]`)].filter((c) => siteOf(c) === site);

  function paint(id, site = own()) {
    for (const c of composers(site, id)) {
      const el = c.querySelector('[data-files]');
      if (el) el.innerHTML = BoardUI.pendingFiles(list(site, id));
      c.dispatchEvent(new CustomEvent('attach-change', { bubbles: true, detail: { id } }));
    }
    for (const fn of listeners) fn(id);
    const waiting = waiters.get(keyOf(site, id));
    if (!waiting || running(site, id)) return;
    waiters.delete(keyOf(site, id));
    for (const resolve of waiting) resolve(allUp(site, id));
  }
  const paintAll = () => { for (const c of document.querySelectorAll('[data-composer]')) paint(c.dataset.composer, siteOf(c)); };

  const isImageType = (type) => /^image\//.test(type);

  // [A change sent again runs once and never undoes a newer one](../../docs/adr/2026-12-26-1400-a-change-sent-again-runs-once-and-never-undoes-a-newer-one.md)
  // A composer's failed uploads go again by themselves on a retry's own times (app-sends.js retryClock), while a send's
  // box goes with its send. online: whether the last upload got an answer.
  let online = true, clock = null;
  const all = () => [...state.values()].flat();
  const isSend = (box) => box.startsWith('send:');
  const retrying = () => all().filter((p) => retryable(p) && !isSend(p.box));
  function onScreen(p) {
    if (document.hidden) return false;
    return composers(p.site, p.box).some((c) => {
      const box = c.getBoundingClientRect();
      return box.height > 0 && box.bottom > 0 && box.top < innerHeight;
    });
  }
  function clockOf() {
    if (clock) return clock;
    clock = globalThis.BoardUI.retryClock({ later: (ms, fn) => setTimeout(fn, ms), online: () => online, shown: onScreen });
    clock.add({ retrying, go: (p) => send(p) });
    return clock;
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) clock?.hide(); else clock?.look(); });
  globalThis.addEventListener?.('online', () => { online = true; clock?.all(); });

  // [A picked file is kept on the device until the board has it](../../docs/adr/2026-12-30-2320-a-picked-file-is-kept-on-the-device-until-the-board-has-it.md)
  // Each picked file is kept in this device's 'files' store (ui-snapshot.js copyStore) under its site and upload id, as
  // {site, upload, box, file}, from the pick until the board has it, or, in a send's box, until the send takes it.
  const rowOf = (p) => `${p.site}/${p.upload}`;
  const disk = (mode, fn) => globalThis.BoardUI.copyStore('files', mode, fn);
  const here = (row) => all().find((p) => p.upload && rowOf(p) === row);
  // The rows this page has the lock of. A page waits for a row's lock before it takes the file up in a composer, so one
  // open in another tab stays that tab's until the tab closes.
  const mine = new Set();
  function hold(row) {
    const locks = globalThis.navigator?.locks;
    if (!locks) { mine.add(row); return Promise.resolve(); }
    return new Promise((held) => { locks.request(`kickflip-file ${row}`, () => { mine.add(row); held(null); return new Promise(() => {}); }); });
  }
  // One change to p's row after another.
  const inTurn = (p, fn) => { p.disk = (p.disk ?? Promise.resolve()).then(fn).catch(() => {}); };
  function keep(p) {
    hold(rowOf(p));
    inTurn(p, () => disk('readwrite', (store) => store.put({ site: p.site, upload: p.upload, box: p.box, file: p.source }, rowOf(p)))
      .catch(() => { p.unkept = true; if (p.status !== 'done') paint(p.box, p.site); }));
  }
  const drop = (p) => { if (p.upload) inTurn(p, () => disk('readwrite', (store) => store.delete(rowOf(p)))); };
  // p's row after its box or its status changed.
  function follow(p) {
    if (p.final || (p.status === 'done' && !isSend(p.box))) { drop(p); return; }
    if (!p.upload) return;
    inTurn(p, () => disk('readwrite', (store) => {
      const was = store.get(rowOf(p));
      was.onsuccess = () => { if (was.result) store.put({ ...was.result, box: p.box }, rowOf(p)); };
      return was;
    }));
  }
  // The files a reload left in composers, each drawn in its own at once. A send's come back with its outbox entry
  // (restore). waits: not sent before its site's drafts are in, as a composer's upload saves its draft, whose other files
  // the page must have by then.
  const ready = new Set();
  async function takeKept() {
    for (const row of await disk('readonly', (store) => store.getAllKeys())) hold(row).then(async () => {
      const kept = await disk('readonly', (store) => store.get(row));
      if (!kept || isSend(kept.box) || here(row)) return;
      const p = { ...picked(kept.site, kept.box, kept.file), upload: kept.upload, waits: !ready.has(kept.site) };
      state.set(keyOf(p.site, p.box), [...list(p.site, p.box), p]);
      if (p.waits) paint(p.box, p.site); else send(p);
    }).catch(() => {});
  }
  function goNow(p) {
    if (!p.waits) return;
    p.waits = false;
    send(p);
  }

  // Each file knows the id it is under (box), which move changes, so an upload still running paints where it now is.
  // A final error (over 20 MB, refused by the board, lost in a reload) is one a retry can't change.
  /** @param {string} site @param {string} box @param {any} file */
  function entry(site, box, { name, type }) {
    const id = 'f' + ++seq;
    return { id, sendId: id, ts: new Date().toISOString(), site, box, name: name || 'file', type: type || 'application/octet-stream', status: 'uploading', progress: 0, tries: 0 };
  }
  const drawnFrom = (p, file) => Object.assign(p, { source: file }, isImageType(p.type) ? { preview: URL.createObjectURL(file) } : {});
  const picked = (site, box, file) => drawnFrom(entry(site, box, file), file);
  function upload(site, id, file) {
    const p = picked(site, id, file);
    state.set(keyOf(site, id), [...list(site, id), p]);
    if (file.size > LIMIT) { Object.assign(p, { status: 'error', error: OVER, final: true }); paint(id, site); return; }
    p.upload = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    keep(p);
    send(p);
  }

  // Sends p's File, read back from the device after a reload, and paints it uploading, still reading as retrying after a
  // failed try. One that gets no answer and moves no further for SEND_LIMIT_MS has failed. → a promise of the try's end
  function send(p) {
    const { site } = p;
    const started = Date.now();
    p.status = 'uploading'; p.progress = 0;
    paint(p.box, site);
    const xhr = new XMLHttpRequest();
    p.xhr = xhr;
    return new Promise((resolve) => {
      let stalled;
      const ended = (change) => {
        clearTimeout(stalled);
        if (p.xhr !== xhr || p.status !== 'uploading') { resolve(null); return; }
        delete p.error;
        Object.assign(p, change);
        if (retryable(p)) {
          p.tries += 1;
          p.retryAt = started + clockOf().gap(p, p.tries);
        }
        paint(p.box, site);
        if (!retryable(p)) follow(p);
        resolve(null);
      };
      const failed = () => { online = false; ended({ status: 'error' }); };
      const watch = () => { clearTimeout(stalled); stalled = setTimeout(() => { failed(); xhr.abort(); }, globalThis.BoardUI.SEND_LIMIT_MS); };
      xhr.open('POST', `${site}/api/upload`);
      xhr.setRequestHeader('x-filename', encodeURIComponent(p.name));
      xhr.setRequestHeader('content-type', p.type);
      xhr.setRequestHeader('x-kickflip-upload', p.upload);
      xhr.upload.onprogress = (e) => { watch(); if (e.lengthComputable) { p.progress = e.loaded / e.total; paint(p.box, site); } };
      xhr.onload = () => {
        let body = null;
        try { body = JSON.parse(xhr.responseText); } catch {}
        const was = online;
        online = Boolean(body) && !xhr.getResponseHeader('x-kickflip-restarting');
        const why = xhr.status === 413 ? OVER : globalThis.BoardUI.refusedWhy({ status: xhr.status, reason: body?.error });
        if (xhr.status === 200 && body) { p.file = body; showStored(site, p); ended({ status: 'done' }); }
        else ended({ status: 'error', ...(why ? { error: why, final: true } : {}) });
        if (online && !was) clockOf().all();
      };
      xhr.onerror = failed;
      xhr.onabort = () => { clearTimeout(stalled); resolve(null); };
      watch();
      if (p.source) { xhr.send(p.source); return; }
      disk('readonly', (store) => store.get(rowOf(p))).then((kept) => {
        // Its X, or a later try, may have come while it was read.
        if (p.xhr !== xhr || p.status !== 'uploading') { clearTimeout(stalled); resolve(null); return; }
        if (!kept) { ended({ status: 'error', error: LOST, final: true }); return; }
        drawnFrom(p, kept.file);
        paint(p.box, site);
        xhr.send(p.source);
      }).catch(() => ended({ status: 'error' }));
    });
  }

  // A file the server stored as another type, a HEIC as a PNG, is drawn from its upload: not every browser can draw the
  // picked one.
  function showStored(site, p) {
    const { name, type, url } = p.file;
    if (!type || type === p.type || !isImageType(type)) return;
    if (p.preview) URL.revokeObjectURL(p.preview);
    Object.assign(p, { name, type, preview: `${site}/${url}` });
  }

  const retryable = (p) => p.status === 'error' && !p.final;
  function retry(site, id, fileId) {
    const p = list(site, id).find((x) => x.id === fileId);
    if (p && retryable(p)) send(p);
  }

  function remove(site, id, fileId) {
    const p = list(site, id).find((x) => x.id === fileId);
    if (!p) return;
    const { xhr } = p;
    p.xhr = null;
    if (p.status === 'uploading') xhr?.abort();
    if (p.preview) URL.revokeObjectURL(p.preview);
    drop(p);
    state.set(keyOf(site, id), list(site, id).filter((x) => x !== p));
    paint(id, site);
  }

  // Pressing the button does not take focus from the text box, so the cursor stays where it was while the picker opens
  // (iOS may still hide the keyboard for its picker), and a pick puts focus back in the box that held it.
  let focused = null;
  document.addEventListener('mousedown', (ev) => {
    const input = ev.target.closest && ev.target.closest('input[data-attach]');
    if (!input) return;
    const a = document.activeElement;
    focused = a && a.tagName === 'TEXTAREA' && input.closest('[data-composer]')?.contains(a) ? a : null;
    ev.preventDefault();
  });
  // Pressing a composer's send button, or a request or Paste chip, does not take focus from the text box either: on a
  // phone a blur starts closing the keyboard, and the send bar riding on it would slide out from under the finger
  // before the click lands. The click's own handler closes the keyboard once it sends (app-threads.js post, new-task.js).
  document.addEventListener('mousedown', (ev) => {
    const b = ev.target.closest && ev.target.closest(`button[type=submit], button[data-paste], ${globalThis.BoardUI.REQUEST_BUTTON}`);
    if (b && b.closest('[data-composer]')) ev.preventDefault();
  });
  document.addEventListener('change', (ev) => {
    const input = ev.target.closest && ev.target.closest('input[data-attach]');
    const c = input && input.closest('[data-composer]');
    if (!c) return;
    addFiles(c, input.files);
    input.value = '';
    if (focused) focused.focus({ preventScroll: true });
    focused = null;
  });
  // A drag of files over a composer marks it .dragging, which outlines its drop zone. dragenter and dragleave fire on
  // each child it crosses, so the composer counts them, and a drop ends the drag.
  const depth = new WeakMap();
  const composerOf = (ev) => (ev.target.closest && ev.target.closest('[data-composer]')) || null;
  const carriesFiles = (ev) => [...(ev.dataTransfer?.types || [])].includes('Files');
  const setDepth = (c, n) => { depth.set(c, n); c.classList.toggle('dragging', n > 0); };
  const addFiles = (c, files) => { for (const f of files) upload(siteOf(c), c.dataset.composer, f); };
  document.addEventListener('dragenter', (ev) => {
    const c = composerOf(ev);
    if (c && carriesFiles(ev)) setDepth(c, (depth.get(c) || 0) + 1);
  });
  document.addEventListener('dragleave', (ev) => {
    const c = composerOf(ev);
    if (c && depth.get(c)) setDepth(c, depth.get(c) - 1);
  });
  // A file drag is taken anywhere on the page, so a drop that misses every composer does nothing in place of the
  // browser opening the file over the board.
  document.addEventListener('dragover', (ev) => { if (carriesFiles(ev)) ev.preventDefault(); });
  document.addEventListener('drop', (ev) => {
    if (!carriesFiles(ev)) return;
    ev.preventDefault();
    const c = composerOf(ev);
    if (!c) return;
    setDepth(c, 0);
    addFiles(c, ev.dataTransfer.files);
  });
  // A paste that carries files attaches them in place of pasting; a paste of text alone pastes as usual.
  document.addEventListener('paste', (ev) => {
    const c = composerOf(ev);
    const files = [...(ev.clipboardData?.files || [])];
    if (!c || !files.length) return;
    ev.preventDefault();
    addFiles(c, files);
  });
  // The Paste chip in an empty text box reads the clipboard at once: text goes in at the cursor, and an image or file
  // attaches. An empty clipboard or a refused read says so in a toast (an attach-notice event, which app.js shows).
  const notify = (c, text) => c.dispatchEvent(new CustomEvent('attach-notice', { bubbles: true, detail: { text } }));
  const NAMES = { 'image/png': 'pasted.png', 'image/jpeg': 'pasted.jpg', 'image/gif': 'pasted.gif', 'image/webp': 'pasted.webp' };
  async function clipboardOf(items) {
    const files = [];
    let text = '';
    for (const item of items) {
      const kinds = item.types.filter((t) => !t.startsWith('text/'));
      for (const type of kinds) files.push(new File([await item.getType(type)], NAMES[type] || 'pasted', { type }));
      if (!kinds.length && item.types.includes('text/plain')) text += await (await item.getType('text/plain')).text();
    }
    return { files, text };
  }
  async function paste(c) {
    let got;
    try {
      got = navigator.clipboard.read
        ? await clipboardOf(await navigator.clipboard.read())
        : { files: [], text: await navigator.clipboard.readText() };
    } catch { notify(c, 'Clipboard access denied.'); return; }
    if (!got.files.length && !got.text) { notify(c, 'Clipboard is empty.'); return; }
    addFiles(c, got.files);
    const box = c.querySelector('textarea');
    if (!got.text || !box) return;
    BoardDraftBox.insert(box, got.text);
    box.dispatchEvent(new Event('input', { bubbles: true }));
    box.focus({ preventScroll: true });
  }
  document.addEventListener('click', (ev) => {
    const chip = ev.target.closest && ev.target.closest('[data-paste]');
    const pc = chip && chip.closest('[data-composer]');
    if (pc) { ev.preventDefault(); paste(pc); return; }
    const b = ev.target.closest && ev.target.closest('[data-unattach]');
    const c = b && b.closest('[data-composer], [data-uploads]');
    if (c) { ev.preventDefault(); remove(siteOf(c), c.dataset.composer || c.dataset.uploads, b.dataset.unattach); return; }
    const r = ev.target.closest && ev.target.closest('[data-retry]');
    const rc = r && r.closest('[data-composer]');
    if (rc) { ev.preventDefault(); retry(siteOf(rc), rc.dataset.composer, r.dataset.retry); }
  });

  takeKept().catch(() => {});

  return {
    files: (id, site = own()) => list(site, id).filter((p) => p.status === 'done').map((p) => p.file),
    busy: (id, site = own()) => running(site, id),
    settled(id, site = own()) {
      if (!running(site, id)) return Promise.resolve(allUp(site, id));
      return new Promise((resolve) => waiters.set(keyOf(site, id), [...(waiters.get(keyOf(site, id)) || []), resolve]));
    },
    /** @param {string} id @param {any[]} files @param {string} [site] */
    restore(id, files, site = own()) {
      const back = files.map(({ upload: named, ...f }) => {
        // One a reload left in a composer, whose send was in the outbox before its row said so, is the send's.
        const held = named && here(`${site}/${named}`);
        if (held) {
          state.set(keyOf(site, held.box), list(site, held.box).filter((x) => x !== held));
          paint(held.box, site);
          held.box = id;
          follow(held);
          return held;
        }
        const p = { ...entry(site, id, f), ...(named ? { upload: named } : {}) };
        if (f.lost || f.error) return { ...p, status: 'error', error: f.error || LOST, final: true };
        // The blob URL a picked image is drawn from dies with its page, so a restored one is drawn from its upload.
        if (f.url) return { ...p, status: 'done', file: f, ...(isImageType(p.type) ? { preview: `${site}/${f.url}` } : {}) };
        return { ...p, waits: true };
      });
      const up = (p) => p.status === 'done';
      state.set(keyOf(site, id), [...list(site, id).filter(up), ...back, ...list(site, id).filter((p) => !up(p))]);
      paint(id, site);
      for (const p of back) goNow(p);
    },
    resume(site = own()) {
      ready.add(site);
      for (const p of all()) if (p.site === site) goNow(p);
      // A send's file with no send left, as when the page ended between the two going, is nobody's.
      for (const row of mine) {
        if (!row.startsWith(`${site}/`) || here(row)) continue;
        disk('readwrite', (store) => {
          const was = store.get(row);
          was.onsuccess = () => { if (was.result && isSend(was.result.box) && !here(row)) store.delete(row); };
          return was;
        }).catch(() => {});
      }
    },
    clear(id, site = own()) {
      for (const p of list(site, id).filter((x) => x.status === 'done')) { if (p.preview) URL.revokeObjectURL(p.preview); drop(p); }
      state.set(keyOf(site, id), list(site, id).filter((p) => p.status !== 'done'));
      paint(id, site);
    },
    onChange(fn) {
      listeners.push(fn);
      return () => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); };
    },
    move(from, to, site = own()) {
      const moving = list(site, from);
      for (const p of moving) p.box = to;
      state.delete(keyOf(site, from));
      state.set(keyOf(site, to), [...list(site, to), ...moving]);
      paint(from, site);
      paint(to, site);
      for (const p of moving) { follow(p); if (isSend(to)) goNow(p); }
    },
    list: (id, site = own()) => list(site, id),
    retryFailed(id, site = own()) { for (const p of list(site, id).filter(retryable)) send(p); },
    saved: (id, site = own()) => list(site, id).map((p) => {
      if (p.status === 'done') return p.upload ? { ...p.file, upload: p.upload } : p.file;
      return { name: p.name, type: p.type, ...(p.final ? { error: p.error } : p.unkept ? { lost: true } : { upload: p.upload }) };
    }),
    paint, paintAll,
  };
})();
