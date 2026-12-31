// docs/adr/2026-12-21-0123-open-cards-live-only-in-the-page.md
// The real board scripts in headless Chrome over a stub server: an expanded card stays expanded through a board switch
// or a resume even when its lane changed meanwhile, and a lane change seen live closes it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { appPage, REPORT_THROWS, servePages } from './app-page.mjs';

const chrome = sharedChrome();

function scenario() {
  const card = (id, lane) => ({ key: `w/${id}`, id, kind: 'work', lane, title: `Task ${id}`, ref: `T-${id}`, fromAsk: id, deps: [], manualSteps: [], othersAt: [] });
  const lanes = Object.fromEntries(['t1', 't2', 't3'].map((id) => [id, 'todo']));
  const board = () => ({ title: 'A', version: 1, generatedAt: '2026-10-30T10:00:00.000Z', items: Object.entries(lanes).map(([id, lane]) => card(id, lane)),
    files: [], needs: [], answers: [], owner: [], ownerTopics: [], doneArchived: 0 });
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  window.fetch = async (url) => {
    const p = new URL(url, location.href).pathname;
    if (p.endsWith('/api/board')) return json(board());
    if (p.endsWith('/api/thread')) return json([]);
    if (p.endsWith('/api/sync')) return json({ threads: {}, notes: {}, questions: {} });
    return json({});
  };
  window.ClaudeSite = { site: (root) => ({ root, url: (p) => new URL(`${root}/${p}`, location.origin).href, send: async () => ({}), events: async () => [], syncBadge() {}, watch: () => ({ stop() {} }) }) };
  window.BoardAttach = { files: () => [], busy: () => false, settled: async () => true, restore() {}, clear() {}, paint() {}, paintAll() {}, list: () => [], move() {}, saved: () => [], retryFailed() {}, resume() {}, onChange: () => () => {} };

  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  // Waits frame by frame for ok, as the board draws what the stub server answered, then settles.
  const drawn = async (ok) => { for (let i = 0; i < 600 && !ok(); i++) await frame(); if (!ok()) throw new Error('never drawn'); for (let i = 0; i < 4; i++) await frame(); };
  let signal = null;
  const mount = () => {
    const root = document.body.appendChild(document.createElement('div'));
    root.className = 'view-board';
    root.innerHTML = BoardView.markup({ title: 'A' });
    const view = BoardView.create(root, '/board-a', { signal: (fn) => { signal = fn; return () => {}; } });
    view.mount();
    return { root, view, el: (id) => root.querySelector(`details.item[data-key="w/${id}"]`), lane: (id) => root.querySelector(`details.item[data-key="w/${id}"]`)?.closest('details.lane')?.dataset.lane };
  };
  const out = {};

  (async () => {
    // A switch away and back: the saved copy has t1 in Todo, the fresh board has it in In Review.
    out.stage = 'first draw';
    let page = mount();
    await drawn(() => page.el('t1'));
    out.stage = 'open t1';
    page.el('t1').open = true;
    await drawn(() => page.view.B.state.openItems.has('w/t1'));
    out.stage = 'copy saved';
    page.view.unmount();
    page.root.remove();
    // The copy is saved once the board notes its version.
    await drawn(() => (localStorage.getItem('site:board-a:copyVersion') || 'null') !== 'null');
    lanes.t1 = 'review';
    out.stage = 'second draw';
    page = mount();
    await drawn(() => page.lane('t1') === 'review');
    out.switched = { open: page.el('t1').open };

    // A resume: t2 moved while the page was hidden.
    page.el('t2').open = true;
    await drawn(() => page.view.B.state.openItems.has('w/t2'));
    lanes.t2 = 'review';
    document.dispatchEvent(new Event('visibilitychange'));
    await drawn(() => page.lane('t2') === 'review');
    out.resume = { open: page.el('t2').open };

    // A lane change seen live still closes the card.
    page.el('t3').open = true;
    await drawn(() => page.view.B.state.openItems.has('w/t3'));
    lanes.t3 = 'review';
    signal();
    await drawn(() => page.lane('t3') === 'review');
    out.live = { open: page.el('t3').open };
  })().catch((e) => { out.error = String(e?.stack || e); }).finally(() => {
    document.body.append(Object.assign(document.createElement('pre'), { id: 'probe', textContent: JSON.stringify(out) }));
  });
}

test('an expanded card stays expanded through a board switch or a resume that finds it in another lane, and a live lane change closes it', { skip: !chromeInstalled }, async () => {
  const page = appPage(scenario, { head: REPORT_THROWS });
  const pages = await servePages((at) => at === '/page.html' && page);
  try {
    const got = await chrome.probe(`${pages.origin}/page.html`, 1280);
    assert.equal(got.error, undefined, got.error);
    assert.equal(got.switched.open, true, 'a board switch keeps a card that moved while another board showed');
    assert.equal(got.resume.open, true, 'a resume keeps a card that moved while hidden');
    assert.equal(got.live.open, false, 'a lane change seen live closes the card');
  } finally { pages.close(); }
});
