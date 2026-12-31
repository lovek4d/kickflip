// The open card's rows of pills wrap greedily, and opening Related to's link search leaves every pill on its line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { appPage, servePages } from './app-page.mjs';

const chrome = sharedChrome();

// Runs in the page: draws the Related to and Tags rows as the card does, once with + Add link and once with its search
// open, at several row widths. → each chip's offsetTop before and after, per width, and the rows' text-wrap.
function scenario() {
  const out = { widths: {} };
  try {
    const related = ['T-11', 'T-222', 'T-33', 'T-4444', 'T-5', 'T-666', 'T-77'].map((ref, i) => ({ key: `w/${i}`, ref, lane: 'todo' }));
    const it = { key: 'w/x', ref: 'T-1', related, tags: ['alpha', 'beta', 'gamma', 'delta'] };
    const tops = (dd) => [...dd.querySelectorAll('.add-chip')].map((c) => c.offsetTop);
    for (let w = 200; w <= 420; w += 10) {
      const grid = document.body.appendChild(document.createElement('dl'));
      grid.className = 'grid';
      grid.style.width = `${w + 120}px`;
      const draw = (search) => { grid.innerHTML = `<dt>Tags</dt><dd>${BoardUI.tagRow(it)}</dd><dt>Related to</dt><dd>${BoardUI.relatedRow(it, search)}</dd><dt>Next</dt><dd>some prose</dd>`; return grid.querySelectorAll('dd'); };
      const before = tops(draw(null)[1]);
      const dds = draw({ typed: '', hits: { hits: [] } });
      out.widths[w] = { before, after: tops(dds[1]) };
      if (w === 200) {
        out.wrap = { tags: getComputedStyle(dds[0]).textWrapStyle, related: getComputedStyle(dds[1]).textWrapStyle, prose: getComputedStyle(dds[2]).textWrapStyle };
        out.hint = dds[1].querySelector('[data-add-field]').placeholder;
      }
      grid.remove();
    }
  } catch (e) { out.error = String(e?.stack || e); }
  const probe = document.createElement('pre');
  probe.id = 'probe';
  probe.textContent = JSON.stringify(out);
  document.body.append(probe);
}

const PAGE = appPage(scenario);

async function serve(run) {
  const pages = await servePages((at) => at === '/page.html' && PAGE);
  try { return await run(`${pages.origin}/page.html`); } finally { pages.close(); }
}

for (const width of [390, 1280]) {
  test(`at ${width}px pill rows wrap greedily and opening Add link's search leaves every chip on its line`, { skip: !chromeInstalled }, async () => {
    const got = await serve((url) => chrome.probe(url, width));
    assert.equal(got.error, undefined, got.error);
    assert.equal(got.hint, 'Search');
    assert.equal(got.wrap.tags, 'auto', 'a row of tags is not balanced');
    assert.equal(got.wrap.related, 'auto', 'the Related to row is not balanced');
    assert.equal(got.wrap.prose, 'balance', 'a prose row keeps balance');
    const wrapped = Object.values(got.widths).filter((r) => new Set(r.before).size > 1);
    assert.ok(wrapped.length > 3, 'the widths tried include wrapping rows');
    for (const [w, { before, after }] of Object.entries(got.widths)) assert.deepEqual(after.slice(0, before.length), before, `at row width ${w}`);
  });
}
