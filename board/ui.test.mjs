import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { fixedDate } from '../shared/fixed-clock.mjs';
import { toneOf } from '../hub/usage.mjs';
import { usageGate } from '../shared/usage-gate.mjs';
import { buildersPriorityView, testSuitesPriorityView } from '../shared/model-views.mjs';
import { footerOf, ownerQuestion, threadOf } from './domain.mjs';
import { boardCss, boardSheets } from './board-css.mjs';

// The one time every test here builds its data from and every renderer counts to: each sandbox's Date stands still at it
// (docs/adr/2026-11-13-1417-ui-tests-freeze-date-in-their-sandbox.md). Local noon, so a day either side stays a day.
const NOW = new Date(2026, 10, 13, 12).getTime();
const PageDate = fixedDate(() => NOW);
const context = vm.createContext({ Date: PageDate, location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'ui-sheet.js', 'draft-box.js','ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-order.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-card-links.js', 'ui-header.js', 'ui-threads.js', 'ui-questions.js', 'ui-markdown.js', 'ui-page-header.js', 'ui-snapshot.js', 'app-sends.js', 'ui-icon-text.js', 'ui-sidebar.js', 'ui-hub.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const ui = context.BoardUI;
// A card as the page draws it carries the footer words the server sends with it (domain.mjs footerOf): a fixture states the
// facts, and any it leaves out of its footer are what the server would have sent.
const workLines = (it, opts) => ui.workLines({ footer: footerOf({ blockedBy: [], ...it }), ...it }, opts);

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&(amp|lt|gt|quot|#39);/g, (e) => ENTITIES[e]).replace(/\s+/g, ' ').trim();
const ago = (hours) => new Date(NOW - hours * 3600000).toISOString();
// The last option, drawn or not, ends where the question's note composer starts.
const beforeComposer = (chunk) => chunk.split('<div class="composer"')[0];
const options = (html) => html.split(/<label class="opt"[^>]*>/).slice(1).map(beforeComposer);
const plain = (v) => JSON.parse(JSON.stringify(v));
// A board view's part, once run in the app, is given B, with no change of the owner's still being sent.
const takeParts = (app, B) => {
  B.own = () => {};
  app.BoardUI.changes = { of: () => null, watch() {} };
  app.BoardView = { part: (fn) => fn(B) };
};
// A grey paused dot and word in the sidebar, as the Hub row draws it (ui-icon-text.js iconText) or as a site's row would
// (ui-progress-bar.js counted).
const PAUSED = /<span class="it it-grey">(?:<span class="it it-current">)?<span class="it-i it-dot" aria-hidden="true"><\/span>(?:<\/span>|<span class="it-w">)paused<\/span>/g;
// What a message marked ts waits on, counted from then.
const waitingSince = (ts) => ui.grayPulse('waiting…', ts);

const openPR = { number: 7, url: 'https://github.com/o/repo/pull/7', state: 'OPEN', isDraft: false, status: 'open', checks: { state: 'pass' } };

const colorsCss = fs.readFileSync(new URL('../shared/colors.css', import.meta.url), 'utf8');
const definedIn = (src) => new Set([...src.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
// Every variable but the text sizes, which base.css names and shared/text-sizes.test.mjs holds.
const usedIn = (src) => new Set([...src.matchAll(/var\((--(?!size-)[\w-]+)\)/g)].map((m) => m[1]));

test('the board and the hub take every colour from shared/colors.css and define none of their own', () => {
  const shared = definedIn(colorsCss);
  const hubCss = fs.readFileSync(new URL('./public/hub.css', import.meta.url), 'utf8');
  const sidebarCss = fs.readFileSync(new URL('./public/sidebar.css', import.meta.url), 'utf8');
  for (const [name, css, local] of [["the board's own sheets", boardCss, definedIn(boardCss)], ['hub.css', hubCss, definedIn(hubCss + ['ui-hub.js', 'runs-sheet.js', 'view-hub-settings.js'].map((f) => fs.readFileSync(new URL(`./public/${f}`, import.meta.url), 'utf8')).join(''))], ['sidebar.css', sidebarCss, definedIn(sidebarCss + fs.readFileSync(new URL('./public/ui-sidebar.js', import.meta.url), 'utf8'))]]) {
    assert.deepEqual([...usedIn(css)].filter((v) => !shared.has(v) && !local.has(v)), [], name);
    assert.deepEqual([...definedIn(css)].filter((v) => shared.has(v)), [], name);
  }
});

test('one human blue: no colour is named for a person or a hue, and every label on an accent fill reads --on-accent', () => {
  assert.deepEqual([...definedIn(colorsCss)].filter((v) => /love|blue/.test(v)), []);
  for (const f of [...boardSheets, 'sidebar.css', 'hub.css']) {
    const css = fs.readFileSync(new URL(`./public/${f}`, import.meta.url), 'utf8');
    const filled = css.split('}').filter((r) => /background:\s*var\(--accent\)/.test(r) && /[^-]color:/.test(r));
    for (const r of filled) assert.match(r, /[^-]color:\s*var\(--on-accent\)/, `${f}: ${r.trim()}`);
  }
});

test("dark mode is OLED black: a pure-black ground, surfaces a step above it, the semantic colours as before", () => {
  const dark = colorsCss.split('@media (prefers-color-scheme: dark)')[1];
  const [, rule] = /:root\s*\{([^}]*)\}/.exec(dark) || [];
  const value = (name) => new RegExp(`${name}:\\s*([^;]+);`).exec(rule)?.[1].trim();
  assert.deepEqual(['--bg', '--panel', '--line', '--text', '--muted', '--chip', '--band', '--claude', '--accent-soft'].map(value),
    ['#000000', '#0b0b0d', '#2a2a30', '#f2f2f5', '#85858f', '#101012', '#0e0e10', '#13100d', '#0e1117']);
  assert.deepEqual(['--accent', '--ok', '--warn', '--bad', '--purple'].map(value), ['#6fa8e8', '#3ccf7f', '#f0ad54', '#ff5c8a', '#ab7df8']);
  assert.doesNotMatch(colorsCss, /data-oled/);
});

test('light mode takes the kickflip icon orange, and its red is crimson', () => {
  const [, rule] = /:root\s*\{([^}]*)\}/.exec(colorsCss.split('@media (prefers-color-scheme: dark)')[0]) || [];
  const value = (name) => new RegExp(`${name}:\\s*([^;]+);`).exec(rule)?.[1].trim();
  assert.deepEqual(['--warn', '--bad'].map(value), ['#d97757', '#c8214f']);
});

test('every border takes the light line colour, a step firmer than the ground', () => {
  const [, rule] = /:root\s*\{([^}]*)\}/.exec(colorsCss.split('@media (prefers-color-scheme: dark)')[0]) || [];
  assert.equal(/--line:\s*([^;]+);/.exec(rule)?.[1].trim(), '#b3b3b7');
});

test('no page or script reads an OLED setting any more', () => {
  for (const f of ['app.html', 'log.html', 'prototype.html', 'prototype-stage.html', 'prototype-kit.js', 'view-hub-settings.js']) {
    assert.doesNotMatch(fs.readFileSync(new URL(`./public/${f}`, import.meta.url), 'utf8'), /oled/i, f);
  }
});

test("every hub.css selector is under .hub-view, so the hub's short class names never reach a board's elements", () => {
  const css = fs.readFileSync(new URL('./public/hub.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const selectors = [];
  const rules = (src) => {
    for (let i = 0; i < src.length;) {
      const open = src.indexOf('{', i);
      if (open < 0) break;
      let depth = 1, end = open + 1;
      for (; depth; end++) depth += src[end] === '{' ? 1 : src[end] === '}' ? -1 : 0;
      const prelude = src.slice(i, open).replace(/^[\s;}]+/, '').trim();
      if (/^@(media|supports)/.test(prelude)) rules(src.slice(open + 1, end - 1));
      else if (!prelude.startsWith('@')) selectors.push(...prelude.split(/,(?![^(]*\))/).map((x) => x.trim()));
      i = end;
    }
  };
  rules(css);
  assert.ok(selectors.length > 50);
  assert.deepEqual(selectors.filter((x) => !/^\.hub-view(?![\w-])/.test(x)), []);
});

test('a closed ask in the Asks lane shows the done icon a done work card shows', () => {
  const css = boardCss;
  const rule = (lane) => new RegExp(`(?:^|\\n)([^{}\\n]*\\.status\\.${lane}\\b[^{}]*)\\{([^}]*)\\}`).exec(css);
  const done = rule('done');
  assert.ok(done);
  const asks = css.split('\n').find((l) => /\.status\.asks\b/.test(l));
  assert.ok(asks, 'no .status.asks rule');
  assert.match(asks, new RegExp(`\\{\\s*${done[2].trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\}`));
});

test('a badge takes one of the six tones, each coloured by a shared colour constant, as a span or a link, and refuses any other tone', () => {
  const css = boardCss;
  const shared = definedIn(colorsCss);
  assert.deepEqual(plain(ui.BADGE_TONES), ['quiet', 'normal', 'notice', 'danger', 'ready', 'merged']);
  for (const tone of ui.BADGE_TONES) {
    assert.equal(ui.badge(tone, 'A &amp; B'), `<span class="chip tone-${tone}">A &amp; B</span>`);
    const color = new RegExp(`\\.chip\\.tone-${tone}\\s*\\{[^}]*color:\\s*var\\((--color-[\\w-]+)\\)`).exec(css)?.[1];
    assert.ok(shared.has(color), tone);
  }
  assert.equal(ui.badge('notice', 'Open questions', { href: 'questions.html#q"1', title: '2 <open>', attrs: { target: '_blank' } }),
    '<a class="chip tone-notice" href="questions.html#q&quot;1" title="2 &lt;open&gt;" target="_blank">Open questions</a>');
  assert.throws(() => ui.badge('warn', 'x'), /warn/);
  assert.throws(() => ui.badge(undefined, 'x'));
});

test('a review chip shows the reviewer\'s GitHub login, its age once it has waited a day, then its mark', () => {
  const chips = (since) => text(ui.reviewChips({ pr: openPR, reviewers: ['Jamie'], review: { Jamie: { state: 'sent', since, github: 'jamie-gh' } } }));
  assert.equal(chips(ago(3)), 'jamie-gh ●');
  assert.equal(chips(ago(50)), 'jamie-gh (2d) ●');
  assert.match(ui.reviewChips({ pr: openPR, reviewers: ['Jamie'], review: { Jamie: { state: 'sent', since: ago(50), github: 'jamie-gh' } } }), /title="Jamie \(jamie-gh\): sent, not reviewed yet"/);
  assert.equal(text(ui.reviewChips({ pr: openPR, reviewers: ['Jamie'], review: { Jamie: { state: 'approved', since: null, github: null } } })), 'Jamie ✓');
});

// A chip per person who reviewed: gray ● pending, orange ● commented, red ✗ changes, green ✓ approved.
test("an open PR's review chips mark each state, the board's reviewers first, then each other GitHub login that reviewed", () => {
  const review = { Ann: { state: 'unsent', since: null, github: 'ann' }, Bo: { state: 'sent', since: ago(3), github: 'bo' }, Cy: { state: 'commented', since: null, github: 'cy' } };
  const otherReviews = [{ github: 'chatgpt-codex-connector', state: 'commented' }, { github: 'dee', state: 'changes' }, { github: 'eli', state: 'approved' }];
  const chips = ui.reviewChips({ pr: openPR, reviewers: ['Ann', 'Bo', 'Cy'], review, otherReviews });
  assert.equal(text(chips), 'ann ● bo ● cy ● chatgpt-codex-connector ● dee ✗ eli ✓');
  assert.deepEqual([...chips.matchAll(/class="chip (tone-\w+)"/g)].map((m) => m[1]), ['tone-quiet', 'tone-quiet', 'tone-notice', 'tone-notice', 'tone-danger', 'tone-ready']);
  assert.match(chips, /title="Ann \(ann\): not sent yet"/);
  assert.match(chips, /title="Cy \(cy\): commented"/);
  assert.match(chips, /title="chatgpt-codex-connector \(not a board reviewer\): commented"/);
  assert.match(chips, /title="dee \(not a board reviewer\): asked for changes"/);
  const merged = ui.reviewChips({ pr: { ...openPR, state: 'MERGED', status: 'merged' }, reviewers: [], review: {}, otherReviews });
  assert.equal(text(merged), 'chatgpt-codex-connector ● dee ✗ eli ✓');
  assert.deepEqual([...merged.matchAll(/class="chip (tone-\w+)"/g)].map((m) => m[1]), ['tone-quiet', 'tone-quiet', 'tone-quiet']);
});

test('a merged or closed PR keeps its review chips at their last state, gray; a PR GitHub has not been read for shows none', () => {
  const review = { Jamie: { state: 'approved', since: null, github: 'jamie-gh' }, Sam: { state: 'changes', since: null, github: null } };
  for (const state of ['MERGED', 'CLOSED']) {
    const chips = ui.reviewChips({ pr: { ...openPR, state, status: state.toLowerCase() }, reviewers: ['Jamie', 'Sam'], review });
    assert.equal(text(chips), 'jamie-gh ✓ Sam ✗');
    assert.deepEqual([...chips.matchAll(/class="chip (tone-\w+)"/g)].map((m) => m[1]), ['tone-quiet', 'tone-quiet']);
    assert.match(chips, /title="Sam: asked for changes"/);
  }
  assert.equal(ui.reviewChips({ pr: { ...openPR, state: undefined, checks: undefined, status: null }, reviewers: ['Jamie'], review }), '');
});

test('a merged PR keeps its last CI in its purple badge tooltip alone, with no CI chip', () => {
  const chips = ui.prChips({ prs: [{ ...openPR, state: 'MERGED', status: 'merged', checks: { state: 'fail', total: 3, fail: 1, pending: 0 } }] });
  assert.equal(text(chips), 'repo#7 ✓');
  assert.match(chips, /^<a class="chip tone-merged" [^>]*title="Merged · CI failing: 1 check"/);
  assert.equal(text(ui.prChips({ prs: [{ ...openPR, state: undefined, status: 'merged', checks: { state: 'pass' } }] })), 'repo#7 ✓');
});

// docs/adr/2026-11-14-1600-a-prs-one-badge-shows-draft-ready-by-ci-or-merged.md
test("a PR's one badge: draft grey dot, ready orange dot, red cross or green check by CI, with the CI in its tooltip", () => {
  const badgeOf = (pr) => ui.prChips({ prs: [{ ...openPR, ...pr }] });
  const look = (pr) => { const c = badgeOf(pr); return [/^<a class="chip (tone-\w+)"/.exec(c)[1], text(c), /title="([^"]*)"/.exec(c)[1]]; };
  assert.deepEqual(look({ isDraft: true, status: 'draft' }), ['tone-quiet', 'repo#7 ●', 'Draft · CI passed']);
  assert.deepEqual(look({ isDraft: true, status: 'draft', checks: { state: 'fail', total: 2, fail: 2, pending: 0 } }), ['tone-quiet', 'repo#7 ●', 'Draft · CI failing: 2 checks']);
  assert.deepEqual(look({ checks: { state: 'pending', total: 4, fail: 0, pending: 3 } }), ['tone-notice', 'repo#7 ●', 'Ready · CI waiting: 3 of 4 checks']);
  assert.deepEqual(look({ checks: undefined }), ['tone-notice', 'repo#7 ●', 'Ready · CI not read yet']);
  assert.deepEqual(look({ checks: { state: 'fail', total: 5, fail: 1, pending: 0 } }), ['tone-danger', 'repo#7 ✗', 'Ready · CI failing: 1 check']);
  assert.deepEqual(look({}), ['tone-ready', 'repo#7 ✓', 'Ready · CI passed']);
  assert.deepEqual(look({ checks: { state: 'none', total: 0, fail: 0, pending: 0 } }), ['tone-ready', 'repo#7 ✓', 'Ready · no CI checks']);
  // Changes requested go by CI alone; the reviewer chip says it.
  assert.equal(look({ reviewDecision: 'CHANGES_REQUESTED' })[0], 'tone-ready');
  assert.match(badgeOf({}), /aria-label="repo#7: Ready · CI passed"/);
  assert.doesNotMatch(badgeOf({}), /CI ✓/);
});

// docs/adr/2026-11-09-1626-gh-refuses-while-githubs-hourly-limit-holds.md
test("while GitHub's limit holds the hub's check, a PR's badge dims and says when it resets", () => {
  const reset = new Date(2026, 10, 9, 15, 12).toISOString();
  const chips = ui.prChips({ prs: [{ ...openPR, limited: reset }] });
  assert.equal(text(chips), 'repo#7 ✓');
  assert.equal([...chips.matchAll(/<a class="chip tone-\w+"[^>]* data-limited="">/g)].length, 1);
  assert.equal([...chips.matchAll(/title="[^"]*· GitHub rate limited, resets at 3:12 pm"/g)].length, 1);
  assert.doesNotMatch(ui.prChips({ prs: [{ ...openPR, limited: null }] }), /data-limited|rate limited/);
});

test("a card with several PRs shows a badge for each, in its order, with that PR's state, CI and link", () => {
  const site = { ...openPR, number: 1, url: 'https://github.com/o/site/pull/1', isDraft: true, status: 'draft', checks: { state: 'fail' } };
  const merged = { ...openPR, state: 'MERGED', status: 'merged' };
  const chips = ui.prChips({ prs: [merged, site] });
  assert.equal(text(chips), 'repo#7 ✓ site#1 ●');
  assert.deepEqual([...chips.matchAll(/<a class="chip (tone-\w+)" href="([^"]+)"/g)].map((m) => [m[1], m[2]]), [
    ['tone-merged', 'https://github.com/o/repo/pull/7'], ['tone-quiet', 'https://github.com/o/site/pull/1'],
  ]);
  assert.equal(ui.prChips({ prs: [] }), '');
});

test("the PR badge alone shows the PR's state, linking to the PR: a purple check once merged, a grey cross once closed, a plain name before GitHub is read", () => {
  assert.deepEqual(plain(ui.PR_STATE), { open: 'open', draft: 'draft', merged: 'merged', closed: 'closed' });
  const merged = ui.prChips({ prs: [{ ...openPR, state: 'MERGED', status: 'merged', checks: undefined }] });
  assert.equal(text(merged), 'repo#7 ✓');
  assert.match(merged, /^<a class="chip tone-merged" href="https:\/\/github\.com\/o\/repo\/pull\/7" title="Merged" [^>]*aria-label="repo#7: Merged">[^<]*<\/a>$/);
  const closed = ui.prChips({ prs: [{ ...openPR, state: 'CLOSED', status: 'closed', checks: undefined }] });
  assert.equal(text(closed), 'repo#7 ✗');
  assert.match(closed, /^<a class="chip tone-quiet" [^>]*title="Closed" [^>]*aria-label="repo#7: Closed">[^<]*<\/a>$/);
  assert.match(ui.prChips({ prs: [{ ...openPR, state: undefined, checks: undefined, status: null }] }), /^<a class="chip tone-quiet" href="[^"]+" target="_blank" rel="noopener">repo#7<\/a>$/);
});

test('the header reads the time since the last change signal or refresh, and the In Review header when GitHub was checked, each saying when it needs a look', () => {
  const checks = { at: ago(4 / 60), every: 30, late: false };
  const fresh = ago(30 / 3600);
  assert.equal(text(ui.statusLine(fresh)), 'now');
  assert.match(ui.statusLine(fresh), /title="Updated [^"]*"/);
  assert.equal(text(ui.statusLine(ago(2 / 60))), '2 min');
  assert.equal(text(ui.statusLine(ago(0))), 'now');
  assert.equal(text(ui.statusLine(ago(2), { orchestrator: 'awake' })), '2 h');
  assert.equal(ui.statusLine(null), '');
  // The time never changes to words: only the span's class (red, orange) and title move.
  const cls = (html) => /class="([^"]*)"/.exec(html)[1];
  for (const opts of [{ orchestrator: 'deaf' }, { link: 'offline' }, { link: 'reconnecting' }, { orchestrator: 'asleep' }, { orchestrator: 'starting' }, { orchestrator: 'paused', limitResets: ago(-1) }]) {
    assert.equal(text(ui.statusLine(fresh, opts)), 'now', JSON.stringify(opts));
  }
  assert.equal(cls(ui.statusLine(fresh, { orchestrator: 'deaf' })), 'fresh', "never coloured: the logo's arrows say it");
  assert.match(ui.statusLine(fresh, { orchestrator: 'deaf' }), /title="Claude not listening\. Updated /);
  assert.equal(cls(ui.statusLine(fresh, { link: 'offline' })), 'fresh');
  assert.equal(cls(ui.statusLine(fresh, { orchestrator: 'paused', limitResets: ago(-1) })), 'fresh');
  assert.equal(cls(ui.statusLine(fresh, { link: 'reconnecting' })), 'fresh');
  assert.match(ui.statusLine(fresh, { link: 'reconnecting' }), /title="Reconnecting…\. Updated /);
  assert.match(ui.statusLine(fresh, { orchestrator: 'asleep' }), /title="Asleep: [^"]*waits on it\. Updated /);
  for (const orchestrator of ['starting', 'waking']) assert.match(ui.statusLine(fresh, { orchestrator }), /title="Starting: /);
  // The time and the arrow go orange (class late) only once the data is more than 60 s old, whatever else the header says.
  const sec = (n) => new Date(NOW - n * 1000).toISOString();
  assert.equal(cls(ui.statusLine(sec(59))), 'fresh');
  assert.equal(cls(ui.statusLine(sec(61))), 'fresh late');
  assert.equal(cls(ui.statusLine(sec(61), { orchestrator: 'deaf', link: 'offline' })), 'fresh late');
  assert.equal(cls(ui.statusLine(sec(59), { orchestrator: 'deaf' })), 'fresh');
  assert.equal(text(ui.statusLine(undefined, { link: 'offline' })), '');
  assert.equal(text(ui.githubLine(checks)), 'GitHub 4 min');
  assert.match(ui.githubLine(checks), /<svg class="gh-mark"[^>]*aria-label="GitHub"/);
  assert.equal(text(ui.githubLine({ ...checks, at: null })), 'GitHub not checked');
  const late = ui.githubLine({ ...checks, at: ago(2), late: true });
  assert.match(late, /^<span class="github late" title="GitHub checked 2 h ago; checks are late">/);
  assert.equal(text(late), 'GitHub 2 h · checks are late');
  const idle = ui.githubLine({ ...checks, at: ago(2), every: null, idle: true });
  assert.doesNotMatch(idle, /late/);
  assert.equal(text(idle), 'GitHub 2 h');
});

test('the page goes quiet after 5 minutes without an answer from the host', () => {
  const at = '2026-10-23T12:00:00Z';
  const later = (min) => Date.parse(at) + min * 60000;
  assert.equal(ui.quiet(at, later(5)), false);
  assert.equal(ui.quiet(at, later(5) + 1), true);
  assert.equal(ui.quiet(null, later(60)), false, 'before any answer there is nothing to grey');
});

// [The ↻ runs the hub's GitHub check and wakes no one](../docs/adr/2026-12-30-1618-the-github-refresh-runs-the-hubs-check.md)
test("the GitHub refresh spins and rests while its tap's check is out, pulses red while it retries, and the line reads why it failed", () => {
  const checks = { at: '2026-10-23T11:59:00.000Z', every: 5 };
  const spinning = (html) => /aria-disabled="true"/.test(html) && /class="[^"]*\bspinning\b/.test(html);
  const line = (tap) => ui.githubLine(checks, { tap });
  const button = (tap) => ui.githubRefresh(tap);
  assert.deepEqual([spinning(button(null)), /Checking…|retrying/.test(line(null))], [false, false]);
  assert.deepEqual([spinning(button({ state: 'checking' })), text(line({ state: 'checking' }))], [true, 'GitHub Checking…']);
  const retrying = button({ state: 'retrying' });
  assert.match(retrying, /class="ghost gh-refresh changing retrying"[^>]*data-send="github-check"/);
  assert.doesNotMatch(retrying, /aria-disabled|spinning/);
  assert.equal(text(line({ state: 'retrying' })), 'GitHub retrying…');
  assert.match(line({ state: 'retrying' }), /class="github failed"/);
  const failed = { state: 'failed', words: 'GitHub’s limit is reached, back at 2:40 pm' };
  assert.equal(text(line(failed)), `GitHub ${failed.words}`);
  assert.match(line(failed), /class="github failed"/);
  assert.ok(!spinning(button(failed)));
  assert.match(ui.githubRefresh(null), /data-check-github/);
  assert.doesNotMatch(ui.githubLine({ ...checks, at: null }, { tap: failed }), /not checked/);
});

test('header controls turn on together once the first board load lands, refresh spinning until then', () => {
  const on = (o) => ({ ...ui.headerControls(o) });
  const waiting = { refresh: false, settings: false, spin: true };
  assert.deepEqual(on({}), waiting);
  assert.deepEqual(on({ wired: true }), waiting);
  assert.deepEqual(on({ boardSettled: true }), { ...waiting, spin: false });
  assert.deepEqual(on({ wired: true, boardSettled: true }), { refresh: true, settings: true, spin: false });
  assert.deepEqual(on({ wired: true, boardSettled: true, link: 'offline' }), { refresh: true, settings: true, spin: false }, 'Settings opens its read-only copy offline');
  assert.deepEqual(on({ wired: true, boardSettled: true, link: 'reconnecting', reloading: true }), { refresh: false, settings: false, spin: true });
});

// docs/adr/2026-11-05-1819-the-board-syncs-by-change-number.md
// docs/adr/2026-11-15-1200-notes-ride-the-boards-sync.md: and the notes of the cards still on it.
test("the saved copy keeps the board whole, its change number included, and the threads and notes of the cards still on it", () => {
  const savedAt = '2026-10-23T08:00:00.000Z';
  const board = { version: 1762400000123, generatedAt: savedAt, items: [{ key: 'w/A', lane: 'todo', changed: 1762400000120 }, { key: 'w/B', lane: 'done', changed: 1762400000123 }] };
  const threads = new Map([['w/B', [{ text: 'b' }]], ['w/A', [{ text: 'a' }]], ['w/gone', [{ text: 'x' }]]]);
  const notes = new Map([['w/A', '# A'], ['w/gone', '# Gone']]);
  const prototypes = new Map([['w/A', { cart: { title: 'Cart' } }], ['w/B', { old: { title: 'Old' } }]]);
  const copy = ui.copyOf(board, { ...ui.keptMaps(), threads, notes, prototypes }, { shape: '1', savedAt, owes: ['done'] });
  assert.deepEqual(plain(copy), { shape: '1', savedAt, board, threads: { 'w/B': [{ text: 'b' }], 'w/A': [{ text: 'a' }] }, notes: { 'w/A': '# A' }, prototypes: { 'w/A': { cart: { title: 'Cart' } } }, resolved: {}, runs: {}, activity: {}, outputs: {}, owes: ['done'] });
  const back = plain(ui.readCopy(plain(copy), '1'));
  assert.deepEqual([back.savedAt, back.board, Object.keys(back.threads), back.notes, back.owes], [savedAt, board, ['w/B', 'w/A'], { 'w/A': '# A' }, ['done']]);
});

test('a stored copy that is damaged, of another shape, undated or holding no change number reads as none', () => {
  const good = plain(ui.copyOf({ version: 7, items: [{ key: 'w/A', lane: 'todo' }] }, ui.keptMaps(), { shape: '1', savedAt: '2026-10-23T08:00:00.000Z' }));
  assert.ok(ui.readCopy(good, '1'));
  assert.equal(ui.readCopy(good, '2'), null);
  for (const odd of [null, undefined, 'text', { ...good, shape: undefined }, { ...good, board: { ...good.board, items: undefined } }, { ...good, savedAt: 'soon' }, { ...good, board: { ...good.board, version: 'v1' } }]) {
    assert.equal(ui.readCopy(odd, '1'), null, JSON.stringify(odd));
  }
  assert.deepEqual(Object.keys(ui.readCopy({ ...good, threads: { 'w/A': 'text', 'w/B': [{ text: 'b' }] } }, '1').threads), ['w/B']);
  assert.deepEqual(plain(ui.readCopy({ ...good, notes: { 'w/A': ['x'], 'w/B': '# B' } }, '1').notes), { 'w/B': '# B' });
  assert.deepEqual(plain(ui.readCopy({ ...good, notes: undefined }, '1').notes), {}, 'a copy saved before notes rode the sync reads as holding none');
});

// [One table says what a device keeps](../docs/adr/2026-12-25-1050-one-table-says-what-a-device-keeps.md)
test("each category keeps a thing by its task's lane now, and a question's details follow the question, not a task", () => {
  const { onBoard, activeLanes, unresolved } = ui.KEEPS;
  const lanes = ['review', 'progress', 'todo', 'done'].map((lane) => ({ lane }));
  assert.deepEqual([...lanes, undefined].map((task) => onBoard(task)), [true, true, true, true, false]);
  assert.deepEqual([...lanes, undefined].map((task) => activeLanes(task)), [true, true, true, false, false]);
  assert.deepEqual(['open', 'answered', 'resolved'].map((state) => unresolved({ state })), [true, true, false]);
  assert.deepEqual(plain(Object.entries(ui.KEPT).map(([name, row]) => [name, row.keep])), [['threads', 'onBoard'], ['notes', 'onBoard'], ...['prototypes', 'resolved', 'runs','activity', 'outputs', 'visuals', 'pictures'].map((name) => [name, 'activeLanes']), ['questions', 'unresolved']]);
});

test("moving a row to the active tasks' category is one word: a Done task's leaves the page and the saved copy, an active one's stays", () => {
  const page = vm.createContext({ location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout });
  for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'ui-enums.js', 'ui-snapshot.js']) {
    const code = fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8');
    vm.runInContext(file === 'ui-enums.js' ? code.replace(/(notes: \{ keep: )'onBoard'/, "$1'activeLanes'") : code, page);
  }
  const { BoardUI } = page;
  assert.equal(BoardUI.KEPT.notes.keep, 'activeLanes');
  const items = [{ key: 'w/A', lane: 'todo' }, { key: 'w/D', lane: 'done' }];
  const held = () => BoardUI.keptMaps({ threads: { 'w/A': [], 'w/D': [], 'w/gone': [] }, notes: { 'w/A': '# A', 'w/D': '# D', 'w/gone': '# Gone' } });
  const copy = plain(BoardUI.copyOf({ version: 1, items }, held(), { shape: '1', savedAt: '2026-12-25T08:00:00.000Z' }));
  assert.deepEqual([copy.threads, copy.notes], [{ 'w/A': [], 'w/D': [] }, { 'w/A': '# A' }]);
  const shown = held();
  BoardUI.dropUnkept(shown, items);
  assert.deepEqual([[...shown.threads.keys()], [...shown.notes.keys()]], [['w/A', 'w/D', 'w/gone'], ['w/A', 'w/gone']], 'the page keeps what it opened for a task off the board');
});

// docs/adr/2026-12-21-1500-the-board-draws-first-and-the-sync-fills-in-the-rest.md
test("a board owes the parts it was saved without and any with a card whose thread it lacks, the open cards' first; a part's questions get their context and options where they lack them", () => {
  const items = ['review', 'todo', 'done', 'done'].map((lane, n) => ({ key: `w/${n}`, lane }));
  const all = new Map(items.map((i) => [i.key, []]));
  const without = (key) => new Map([...all].filter(([k]) => k !== key));
  assert.deepEqual(plain(ui.owedParts({ items }, all, [])), []);
  assert.deepEqual(plain(ui.owedParts({ items }, all, ['done'])), ['done']);
  assert.deepEqual(plain(ui.owedParts({ items }, without('w/1'), ['done'])), ['open', 'done']);
  assert.deepEqual(plain(ui.owedParts({ items }, without('w/3'), [])), ['done']);
  const board = { items, owner: [{ id: 'q1', question: 'One?' }, { id: 'q2', question: 'Two?', context: 'Newer', options: [] }] };
  assert.deepEqual(plain(ui.withQuestions(board, { q1: { context: 'Why', options: [{ id: 'A' }] }, q2: { context: 'Older', options: [{ id: 'B' }] } }).owner),
    [{ id: 'q1', question: 'One?', context: 'Why', options: [{ id: 'A' }] }, { id: 'q2', question: 'Two?', context: 'Newer', options: [] }]);
});

test('when the catch-up lands on the saved copy, only lines whose text changed or that are new flash', () => {
  assert.deepEqual([...ui.changedLines({ a: 'Running tests', b: '2', c: 'gone' }, { a: 'Running tests', b: '3', d: 'new' })], ['b', 'd']);
  assert.deepEqual([...ui.changedLines({}, {})], []);
});

test('every page header has a logo, a back arrow where needed, the title and disabled controls', () => {
  const logo = ui.header({ lead: 'logo', title: 'iOS <Orchestrator>' });
  assert.match(logo, /^<header class="top"><div class="brand"><a class="hub" href="\/_hub\/" aria-label="Boards"><svg class="logo" [^>]*>.*?<\/svg><\/a><h1>iOS &lt;Orchestrator&gt;<\/h1><\/div>/);
  assert.match(logo, /<button class="ghost spinning" id="refresh" type="button" disabled/);
  assert.match(logo, /<span class="muted" id="status">…<\/span>/);
  assert.doesNotMatch(logo, /settingsLink/, 'the gear is a row of the board menu');
  assert.equal(text(logo), 'iOS <Orchestrator> …');

  // navAfter's slot is right of the refresh and its time and ends the nav: the board's search and pane toggle
  // (docs/adr/2026-12-04-1107-the-board-filter-is-the-board-menus-show-row.md).
  const withSlot = ui.header({ lead: 'logo', title: 'Board', navAfter: '<span id="paneToggle"></span>' });
  assert.match(withSlot, /id="refresh"[^]*id="status"[^]*<\/span><span id="paneToggle"><\/span><\/nav>/);
  assert.doesNotMatch(withSlot, /questionsLink|waitsChip/);

  const back = ui.header({ lead: 'back', backHref: '/', backLabel: 'Back to Claude', title: 'Settings', time: 'now' });
  assert.match(back, /^<header class="top"><div class="brand"><a class="hub" href="\/_hub\/" aria-label="Boards"><svg class="logo" [^>]*>.*?<\/svg><\/a><a class="back" href="\/" aria-label="Back to Claude"><svg width="24" height="24"[^>]*>.*?<\/svg><\/a><h1>Settings<\/h1><\/div>/);
  assert.equal((back.match(/class="hub"/g) || []).length, 1);
  assert.ok(back.indexOf('class="hub"') < back.indexOf('class="back"'), 'the icon comes before the back button');
  assert.match(back, /id="status">now</);

  const bare = ui.header({ lead: 'back', title: 'Notes', titleId: 'gtitle', backId: 'back', controls: false, trail: '<span class="muted small" id="progress"></span>' });
  assert.match(bare, /<a class="back" href="\.\/" id="back" aria-label="Back to the board">/);
  assert.match(bare, /<h1 id="gtitle">Notes<\/h1><\/div><span class="muted small" id="progress"><\/span><\/header><script>[\s\S]*<\/script>$/);
  assert.doesNotMatch(bare, /id="refresh"|settingsLink/);
  assert.doesNotMatch(logo, /<script>/);
});

test("a board's sidebar row shows its whole-window context at the top right beside its name, in its tone and dimmed once stale", () => {
  const site = (route, ctx) => ({ route, title: route, board: true, count: 0, icon: '', sub: { status: { shape: 'pulse', colour: 'orange', word: 'Working' }, stale: false, chips: null }, ctx });
  const ago = (ms) => new Date(NOW - ms).toISOString();
  const html = ui.sidebar({ sites: [site('a', { window: 19, percent: 62, tone: null, at: ago(60_000) }), site('b', { window: 91, percent: 100, tone: 'danger', at: ago(3 * 3600_000) }), site('c', null), site('d'),
    site('e', { window: 81, percent: 98, tone: 'notice', at: ago(60_000) }), site('f', { percent: 0, tone: null, at: ago(60_000) })] });
  const heads = [...html.matchAll(/<span class="sb-head">(.*?<\/span>)<\/span>(?=<span class="sb-sub">|<\/span><\/a>)/g)].map((m) => m[1]);
  assert.deepEqual(heads, [
    '<span class="sb-title">a</span><span class="sb-ctx" title="19% ctx, 62% to compact">19% ctx</span>',
    '<span class="sb-title">b</span><span class="sb-ctx danger stale" title="91% ctx, 100% to compact, read 3 h ago">91% ctx</span>',
    '<span class="sb-title">e</span><span class="sb-ctx notice" title="81% ctx, 98% to compact">81% ctx</span>',
  ]);
  assert.equal(html.match(/sb-ctx/g).length, 3);
  assert.doesNotMatch(html, /<span class="sb-status">.*?Working<\/span><\/span><span class="sb-ctx/);
  assert.match(html, /<span class="sb-title">c<\/span><span class="sb-sub">/);
});

test("the Kickflip sidebar lists Hub, notifications, Pages, then Boards with New last", () => {
  const site = (route, board, count, sub = null) => ({ route, title: route.toUpperCase(), board, count, icon: `<i data-r="${route}"></i>`, sub });
  const data = {
    sites: [site('ios', true, 2, { status: null, stale: false, chips: [{ lane: 'action', text: '2 action needed' }] }), site('learn', false, 1), site('shop', true, 0), site('hub', true, 3)],
    hub: { tone: 'ok', word: 'healthy', detail: '4 of 4 sites up' }, notifications: { state: 'on', text: 'On' }, polling: { text: 'Every 15 min · next 4:45pm' },
  };
  const html = ui.sidebar(data, { here: 'ios', device: 'on' });
  assert.equal(text(html), 'Kickflip Hub healthy Pages LEARN Boards IOS 2 action needed SHOP HUB New');
  const utility = (html) => /<section class="sb-utility"[^>]*>(.*?)<\/section>/.exec(html)[1];
  assert.deepEqual([...utility(html).matchAll(/href="([^"]+)"/g)].map((m) => m[1]), ['/_hub/']);
  assert.match(html, /^<header class="top"><div class="brand"><a class="hub" href="\/_hub\/" aria-label="Hide boards" title="Hide boards" data-sidebar-close=""><svg class="logo" [^>]*>.*?<\/svg><\/a><h2>Kickflip<\/h2><\/div><div class="nav"><button type="button" class="sb-close" data-sidebar-close aria-label="Close boards"><svg [^>]*>.*?<\/svg><\/button><\/div><\/header>/);
  assert.doesNotMatch(html, /<h1|id="refresh"|settingsLink/);
  assert.match(html, /<a class="sb-row on" href="\/ios\/" aria-current="page"><i data-r="ios"><\/i>/);
  assert.match(html, /href="\/_hub\/"[^>]*>.*Hub<\/span>/);
  assert.equal(ui.othersWaiting(data, 'ios'), 4);
  assert.equal(ui.othersWaiting(data, '_hub'), 6);
  const turnOn = utility(ui.sidebar(data, { device: 'off' }));
  assert.match(text(turnOn), /Turn on notifications Off on this device/);
  assert.match(turnOn, /href="\/_hub\/#devices"/);
  assert.doesNotMatch(turnOn, />Settings</);
  for (const [device, notifications, status, red] of [
    ['blocked', data.notifications, ' Notifications blocked on this device', true],
    ['on', { state: 'off', text: 'Off' }, ' Notifications off', true],
    ['on', { state: 'on', text: 'On' }, '', false],
  ]) {
    const hubRow = utility(ui.sidebar({ ...data, notifications }, { device }));
    assert.equal(text(hubRow), `Hub healthy${status}`);
    assert.equal(/class="it it-red"><span class="it-i it-dot" aria-hidden="true"><\/span><span class="it-w">Notifications/.test(hubRow), red);
  }
  for (const here of ['_hub', '_hub/', '_hub/settings', '_hub/settings/polling']) {
    const selected = [...ui.sidebar(data, { here }).matchAll(/<a class="sb-row on" href="([^"]+)" aria-current="page"/g)].map((m) => m[1]);
    assert.deepEqual(selected, ['/_hub/'], here);
  }
  assert.match(ui.sidebar({ sites: [] }), /data-new-board aria-haspopup="dialog"/);
});

test("pending boards have muted non-link rows, a failed start keeps its name with failed to start and opens its sheet, and New stays last in Boards", () => {
  const data = { sites: [{ route: 'page', title: 'Page', board: false, icon: '' }], starting: [
    { route: 'new', title: 'Backend <audit>', step: 'cloning', percent: 12, stepAt: new Date(NOW).toISOString(), failed: false },
    { route: 'cloning', title: 'Cloning board', step: 'cloning', stepAt: new Date(NOW).toISOString(), failed: false },
    { route: 'old', title: 'Old board', failed: true },
    { route: 'broken', title: 'Broken', failed: true, error: 'claude --bg failed (1): <Not signed in>' },
  ] };
  const html = ui.sidebar(data, { switching: true });
  assert.match(html, /<div class="sb-row sb-starting" data-starting="new">.*?<span class="sb-title">Backend &lt;audit&gt;<\/span>.*?cloning \(12%\)<\/span>/);
  assert.match(html, /data-starting="cloning">.*?Cloning board.*?cloning \(0%\)<\/span>/);
  for (const [route, title] of [['old', 'Old board'], ['broken', 'Broken']]) {
    const row = new RegExp(`<button type="button" class="sb-row sb-starting sb-failed" data-starting="${route}" data-failed-start="${route}" aria-haspopup="dialog">.*?</button>`).exec(html)?.[0];
    assert.match(row, new RegExp(`<span class="sb-title">${title}</span><span class="sb-sub">failed to start</span></span></button>$`));
  }
  assert.doesNotMatch(html, /Didn't start|Not signed in|Dismiss|→/);
  assert.doesNotMatch(html, /href="\/(new|old)\//);
  assert.ok(html.indexOf('data-starting="old"') < html.indexOf('data-new-board'));
  assert.ok(html.indexOf('>Pages<') < html.indexOf('>Boards<'));
  assert.match(html, /data-new-board[\s\S]*?<\/button><\/div><\/section><\/div>/);
  assert.deepEqual(plain(ui.switchKeys(data)).map((r) => r.href), ['/page/', '/_hub/']);
});

// docs/adr/2026-11-18-0800-tapping-a-down-course-resumes-it-for-the-next-lesson.md
test("a course page whose session is down carries the tap that asks to resume it; a running one and a board's row do not", () => {
  const down = { route: 'rust', title: 'Rust "ownership"', board: false, icon: '', listen: 'asleep' };
  const html = ui.sidebar({ sites: [down, { ...down, route: 'go', listen: 'starting' }, { ...down, route: 'plain', listen: undefined }, { route: 'shop', title: 'Shop', board: true, icon: '', listen: 'asleep' }] }, { now: NOW });
  assert.equal([...html.matchAll(/data-resume-course="([^"]+)"/g)].map((m) => m[1]).join(), 'rust');
  assert.match(html, /data-title="Rust &quot;ownership&quot;"/);
});

// docs/adr/2026-11-18-0600-new-starts-a-board-or-a-teach-course.md
test("a starting course's row ends the Pages group, above the Boards label, orange while /teach writes lesson 1, and a failed one reads /teach failed", () => {
  const at = new Date(NOW - 42_000).toISOString();
  const data = { sites: [{ route: 'learn', title: 'Learn', board: false, icon: '' }, { route: 'shop', title: 'Shop', board: true, icon: '' }], starting: [
    { route: 'rust', title: 'Rust ownership', course: true, step: 'starting', stepAt: at, failed: false },
    { route: 'shop-2', title: 'Shop 2', step: 'cloning', stepAt: at, failed: false },
    { route: 'bread', title: 'Bread', course: true, failed: true, error: 'claude --bg failed (1)' },
  ] };
  const html = ui.sidebar(data, { now: NOW });
  const pages = /<section class="sb-pages"[^>]*>(.*?)<\/section>/.exec(html)[1];
  const boards = /<section class="sb-boards"[^>]*>(.*?)<\/section>/.exec(html)[1];
  assert.equal(text(pages), 'Pages Learn Rust ownership writing lesson 1 Bread /teach failed');
  assert.match(pages, /<div class="sb-row sb-starting sb-course" data-starting="rust"><span class="icon sb-plus sb-start-icon" aria-hidden="true"><svg [^>]*><path d="M2 5h6/);
  assert.match(pages, /class="it it-orange" data-since="[^"]+" data-word="writing lesson 1"><span class="it it-current"><span class="it-i it-dot" aria-hidden="true"><\/span><\/span>writing lesson 1<\/span>/);
  assert.doesNotMatch(pages, /sb-steps/, 'a course has one step and no bars');
  assert.match(pages, /data-failed-start="bread"/);
  assert.match(text(boards), /^Boards Shop Shop 2 .*New$/);
  assert.equal(text(ui.sidebar({ sites: [], starting: [data.starting[0]] }, { now: NOW })).includes('Pages Rust ownership'), true, 'a course alone shows the Pages label');
  assert.equal(text(ui.sidebar({ sites: [], starting: [{ ...data.starting[0], activity: 'Searching the web' }] }, { now: NOW })).includes('Searching the web (now)'), false);
});

// docs/adr/2026-12-08-0200-new-board-is-the-clone-and-the-board-opens-after-it.md
test("a starting board's row is its clone alone: the download arrow, a title that is no link, one bar section filled to git's percent, and how long it has cloned", () => {
  const now = Date.parse('2026-11-04T19:00:00.000Z');
  const at = (seconds) => new Date(now - seconds * 1000).toISOString();
  const row = (s) => {
    const html = ui.sidebar({ sites: [], starting: [{ route: 'audit', title: 'Backend audit', branch: 'main', failed: false, ...s }] }, { now, here: 'audit' });
    return /<div class="sb-row sb-starting" data-starting="audit">.*?<\/div>/.exec(html)[0];
  };
  const arrow = '<span class="icon sb-plus sb-start-icon" aria-hidden="true"><svg [^>]*><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 20h14"/></svg></span>';
  const shape = (percent, caption) => new RegExp(`^<div class="sb-row sb-starting" data-starting="audit">${arrow}<span class="sb-text"><span class="sb-title">Backend audit</span>`
    + `<span class="sb-steps"><span class="phase-bars" role="img" aria-label="cloning, ${percent}%" title="cloning, ${percent}%"><i class="fill" style="--p:${percent}%"></i></span></span>`
    + `<span class="sb-sub sb-step"><span data-since="[^"]+" data-word="[^"]+">${caption.replace(/[()]/g, '\\$&')}</span></span></span></div>$`);
  assert.match(row({ step: 'cloning', stepAt: at(7.9), percent: 42 }), shape(42, 'cloning (42%)'));
  assert.match(row({ step: 'cloning', stepAt: at(125) }), shape(0, 'cloning (0%) (2m)'));
  assert.match(row({ step: 'cloning', stepAt: new Date(now + 4000).toISOString(), percent: 5 }), /cloning \(5%\)<\/span>/, "a host clock ahead of this device's shows no duration");
  assert.equal(text(ui.startCaption({ step: 'cloning', percent: 90, stepAt: at(60) }, now)), 'cloning (90%) (1m)');
  assert.equal(ui.startBanner, undefined, 'no banner over a board page');
  assert.equal(ui.START_STEPS, undefined);
  const html = ui.sidebar({ sites: [], starting: [{ route: 'bad', title: 'Bad', failed: true }] });
  assert.doesNotMatch(html, /sb-start-icon/);
  assert.match(html, /sb-failed[^>]*>\s*<span class="icon sb-plus" aria-hidden="true"><svg [^>]*><path d="M12 5v14M5 12h14"\/>/);
  assert.match(html, /data-new-board[^>]*><span class="icon sb-plus" aria-hidden="true"><svg [^>]*><path d="M12 5v14M5 12h14"\/>/);
});

test("a failed start's sheet labels its folder from home with a directory boundary, and without home shows the whole path", () => {
  const home = '/Users/you';
  for (const [repo, label] of [[`${home}/x`, '~/x'], [home, '~'], ['/opt/x', '/opt/x'], [`${home}2/x`, `${home}2/x`]]) {
    const failed = { route: 'new', title: 'New', repo, failed: true };
    assert.ok(ui.failedStart(failed, { home }).includes(`<dt>Repo</dt><dd>${label}</dd>`));
    assert.ok(ui.failedStart(failed).includes(`<dt>Repo</dt><dd>${repo}</dd>`));
  }
});

test("a failed start's sheet names it, shows its error or the 15-minute wait, what the start used and when it was asked, and offers Retry only for a New board's clone, which records its branch", () => {
  const now = Date.parse('2026-11-02T15:00:00Z');
  const ago = (min) => new Date(now - min * 60_000).toISOString();
  const entities = { '&lt;': '<', '&gt;': '>', '&amp;': '&', '&#39;': "'", '&quot;': '"' };
  const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&[#\w]+;/g, (e) => entities[e]).replace(/\s+/g, ' ').trim();
  const clone = '/Users/you/dev/.repos/acme/firmware';
  const failed = { route: 'firmware', title: 'Firm <ware>', repo: clone, branch: 'release/next', askedAt: ago(3), failed: true,
    tickets: { source: 'github' }, error: 'claude --bg failed (1): <Not signed in>' };
  const sheet = ui.failedStart(failed, { home: '/Users/you', now });
  assert.match(sheet, /<h2 id="failedStartTitle">Firm &lt;ware&gt; failed to start<\/h2>/);
  assert.equal(text(sheet), 'Firm <ware> failed to start ✕ claude --bg failed (1): <Not signed in> Repo ~/dev/.repos/acme/firmware Branch release/next External tickets GitHub issues Asked 3 min ago Dismiss Retry');
  assert.match(sheet, /<button type="button" class="primary" data-failed-retry>Retry<\/button>/);
  for (const [tickets, label] of [[{ source: 'github' }, 'GitHub issues'], [{ source: 'github', account: 'octo' }, 'GitHub issues · octo'], [{ source: 'linear', workspace: 'acme', team: 'ENG', project: 'p1' }, 'Linear · ENG'], [{ source: 'none' }, 'None']]) {
    assert.ok(ui.failedStart({ ...failed, tickets }, { now }).includes(`<dt>External tickets</dt><dd>${label}</dd>`), label);
  }
  const timedOut = { ...failed, error: undefined, askedAt: ago(0.5) };
  assert.match(text(ui.failedStart(timedOut, { now })), /failed to start ✕ Its clone didn't finish within 15 minutes\. Repo .* Asked just now Dismiss Retry$/);
  assert.match(text(ui.failedStart({ ...timedOut, askedAt: ago(59) }, { now })), /Asked 59 min ago/);
  assert.doesNotMatch(text(ui.failedStart({ ...timedOut, askedAt: ago(90) }, { now })), /min ago|just now/);
  const started = ui.failedStart({ route: 'cli', title: 'CLI', repo: clone, askedAt: ago(20), failed: true }, { now });
  assert.match(text(started), /Repo \S+ Asked 20 min ago Dismiss$/);
  assert.doesNotMatch(started, /Branch|External tickets|data-failed-retry/);
  const course = ui.failedStart({ route: 'rust', title: 'Rust', repo: '/Users/you/.claude/kickflip/pages/rust', course: true, askedAt: ago(50), failed: true }, { home: '/Users/you', now });
  assert.equal(text(course), "Rust failed to start ✕ Its session didn't answer within 45 minutes. Repo ~/.claude/kickflip/pages/rust Asked 50 min ago Dismiss");
});

test("switch mode numbers the first nine boards in sidebar order, and gives every row a letter from its name, boards claiming first in the order they joined, so a new board moves only a page's or a Hub row's letter", () => {
  const site = (route, title, created, board = true) => ({ route, title, board, created, icon: '<span class="icon" style="--c:#000" aria-hidden="true"><svg></svg></span>' });
  const live = [site('backend-audit', 'Backend Audit', '2026-10-22T21:47:40Z'), site('hub-orchestrator', 'Hub Orchestrator', '2026-10-29T21:49:30Z'),
    site('ios-orchestrator', 'iOS Orchestrator', '2026-10-22T19:19:11Z'), site('learn', 'Sync V2.1 course', '2026-10-22T05:35:39Z', false),
    site('shipyard-orchestrator', 'Shipyard Orchestrator', '2026-10-23T20:06:41Z'), site('software-pipeline', 'Software Pipeline', '2026-10-30T09:00:00Z')];
  const keys = (sites) => plain(ui.switchKeys({ sites })).map((k) => [k.title, k.num ?? null, k.letter ?? null]);
  assert.deepEqual(keys(live), [
    ['Backend Audit', '1', 'b'], ['Hub Orchestrator', '2', 'h'], ['iOS Orchestrator', '3', 'i'], ['Shipyard Orchestrator', '4', 's'], ['Software Pipeline', '5', 'o'],
    ['Sync V2.1 course', null, 'y'], ['Hub', null, 'u'],
  ]);

  const added = [...live.slice(0, 2), site('inkwell', 'Inkwell', '2026-10-30T10:00:00Z'), ...live.slice(2)];
  assert.deepEqual(keys(added), [
    ['Backend Audit', '1', 'b'], ['Hub Orchestrator', '2', 'h'], ['Inkwell', '3', 'n'], ['iOS Orchestrator', '4', 'i'], ['Shipyard Orchestrator', '5', 's'], ['Software Pipeline', '6', 'o'],
    ['Sync V2.1 course', null, 'y'], ['Hub', null, 'u'],
  ]);

  const many = [site('a0', 'Zed One'), site('a1', 'Zed Two', '2026-10-21T00:00:00Z'), ...Array.from({ length: 8 }, (_, i) => site(`a${i + 2}`, `Q${i + 2}`, '2026-10-22T00:00:00Z'))];
  const k = keys(many);
  assert.deepEqual([k[0], k[1], k[2], k[9]], [['Zed One', '1', 'e'], ['Zed Two', '2', 'z'], ['Q2', '3', 'q'], ['Q9', null, null]]);

  const html = ui.sidebar({ sites: live }, { here: 'ios-orchestrator', device: 'off', switching: true });
  assert.match(html, /href="\/ios-orchestrator\/"[^>]*><span class="icon"[^>]*><svg><\/svg><span class="ks-key">3<\/span><\/span><span class="sb-text"><span class="sb-title"><span class="ks-u">i<\/span>OS Orchestrator</);
  assert.match(html, /href="\/learn\/"[^>]*><span class="icon"[^>]*><svg><\/svg><span class="ks-key">y<\/span><\/span><span class="sb-text"><span class="sb-title">S<span class="ks-u">y<\/span>nc V2\.1 course</);
  assert.doesNotMatch(html, /href="\/_hub\/settings"/);
  assert.match(text(html), /^Kickflip u H u b Turn on notifications Off on this device Pages /);
  assert.match(html, /<div class="sb-label ks-label"><span class="ks-label-text">Boards<\/span><span class="ks-label-hint" role="status">– press a key to switch<i class="ks-bar"><\/i><\/span><\/div>/);
  assert.doesNotMatch(ui.sidebar({ sites: live }, { here: 'ios-orchestrator' }), /ks-(?!label(-text)?")/);
});

test("a back arrow goes one step back after a page on this hub, and to its href after a push, on that push's reloads, with nothing before it, or framed in the app", () => {
  const script = /<script>([\s\S]*)<\/script>$/.exec(ui.header({ lead: 'back', backHref: './#selectedCard=w%2FA1', title: 'Prototype' }))[1];
  const store = new Map();
  const tap = ({ url, referrer = '', depth = 2, nav = 'navigate', framed = false }) => {
    let onClick = null;
    let back = false;
    vm.runInNewContext(script, {
      URL, URLSearchParams, self: 'page', top: framed ? 'app' : 'page',
      location: new URL(url),
      document: { referrer, addEventListener: (kind, fn) => { if (kind === 'click') onClick = fn; } },
      history: { length: depth, back: () => { back = true; } },
      sessionStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
      performance: { getEntriesByType: () => [{ type: nav }] },
    });
    let followed = true;
    onClick({ target: { closest: (sel) => (sel === 'a.back' ? {} : null) }, preventDefault: () => { followed = false; } });
    return followed ? 'href' : back && 'back';
  };
  const page = 'https://mac.ts.net/orch/prototype-x.html?q=q1';
  assert.equal(tap({ url: page, referrer: 'https://mac.ts.net/orch/questions.html' }), 'back');
  assert.equal(tap({ url: page, referrer: 'https://mac.ts.net/' }), 'back');
  assert.equal(tap({ url: `${page}&from=push`, referrer: 'https://mac.ts.net/orch/questions.html' }), 'href');
  assert.equal(tap({ url: page, referrer: 'https://mac.ts.net/orch/questions.html', nav: 'reload' }), 'href');
  assert.equal(tap({ url: page, referrer: 'https://mac.ts.net/orch/questions.html' }), 'back');
  assert.equal(tap({ url: page, depth: 1 }), 'href');
  assert.equal(tap({ url: page, referrer: 'https://elsewhere.example/' }), 'href');
  assert.equal(tap({ url: page, referrer: 'https://mac.ts.net/orch/questions.html', framed: true }), 'href');
});

test("a board's fragment names the focused card and the filter boxes a link shows, reads the older #item= link as the card, and a card change drops the rest", () => {
  const routerContext = vm.createContext({ Date: PageDate, URL });
  vm.runInContext(fs.readFileSync(new URL('./public/router.js', import.meta.url), 'utf8'), routerContext);
  const { fragmentOf, hashWith, viewOf } = routerContext.AppRouter;
  const none = { selectedCard: null, show: null };
  assert.deepEqual(plain(fragmentOf('#selectedCard=w%2FA1')), { ...none, selectedCard: 'w/A1' });
  // An old link's &reply reads as no key of its own.
  assert.deepEqual(plain(fragmentOf('#item=w%2FA1&reply')), { ...none, selectedCard: 'w/A1' });
  assert.deepEqual(plain(fragmentOf('#show=action,questions')), { ...none, show: ['action', 'questions'] });
  assert.deepEqual(plain(fragmentOf('')), none);
  assert.equal(hashWith('#item=w%2FA1&reply', {}), '#selectedCard=w%2FA1');
  assert.equal(hashWith('#show=questions', { selectedCard: 'w/B' }), '#selectedCard=w%2FB');
  assert.equal(hashWith('#selectedCard=w%2FA1', { selectedCard: null }), '');
  const read = (url) => plain(viewOf(`https://mac.ts.net${url}`, { boards: new Set(['orch']), base: 'https://mac.ts.net/orch/' }));
  assert.deepEqual(read('/orch/#show=action,questions'), { kind: 'board', route: 'orch', hash: '#show=action,questions' });
  assert.deepEqual(read('/orch/questions.html#openItemsCard=q-1'), { kind: 'questions', route: 'orch', id: 'q-1' });
  assert.deepEqual(read('/orch/questions.html'), { kind: 'questions', route: 'orch', id: null });
});

test("the app's router reads every hub URL as a view and writes each view back as that URL, every push link's shape included, and mounts a board, its Settings, an old Waiting on you link and Notes, the hub's pages, and every other page in a frame, in place", () => {
  const routerContext = vm.createContext({ Date: PageDate, URL });
  vm.runInContext(fs.readFileSync(new URL('./public/router.js', import.meta.url), 'utf8'), routerContext);
  const { viewOf, urlOf, mounted } = routerContext.AppRouter;
  const base = 'https://mac.ts.net/orch/';
  const read = (url) => plain(viewOf(`https://mac.ts.net${url}`, { boards: new Set(['orch']), base }));
  const table = [
    ['/', { kind: 'start' }],
    ['/orch/', { kind: 'board', route: 'orch', hash: '' }],
    ['/orch/#selectedCard=w%2FA1&reply', { kind: 'board', route: 'orch', hash: '#selectedCard=w%2FA1&reply' }],
    ['/orch/settings.html', { kind: 'settings', route: 'orch' }],
    ['/orch/questions.html#q-1', { kind: 'questions', route: 'orch', id: 'q-1' }],
    ['/orch/notes.html?item=w%2FA1', { kind: 'notes', route: 'orch', item: 'w/A1' }],
    ['/_hub/', { kind: 'hub' }],
    ['/_hub/settings', { kind: 'hub', hash: '#notifications' }],
    ['/_hub/settings#rules', { kind: 'hub', hash: '#rules' }],
    ['/_hub/#nightly', { kind: 'hub', hash: '#nightly' }],
    ['/orch/prototype-sidebar.html?q=q1&from=push', { kind: 'frame', route: 'orch', url: '/orch/prototype-sidebar.html?q=q1&from=push' }],
    ['/orch/shots-gallery.html', { kind: 'frame', route: 'orch', url: '/orch/shots-gallery.html' }],
    ['/learn/', { kind: 'frame', route: 'learn', url: '/learn/' }],
    ['/learn/lessons/lesson-2.html#top', { kind: 'frame', route: 'learn', url: '/learn/lessons/lesson-2.html#top' }],
  ];
  for (const [url, view] of table) {
    assert.deepEqual(read(url), view, url);
    assert.equal(urlOf(view), url === '/_hub/settings' ? '/_hub/#notifications' : url.replace('/_hub/settings#', '/_hub/#'), url);
  }
  // The old Polling page, which pushes and bookmarks may still link, opens Overnight work.
  assert.deepEqual(read('/_hub/settings/polling?w=09%3A00'), { kind: 'hub', hash: '#nightly' });
  assert.deepEqual(read('/orch/plan.html?item=w%2FA1'), { kind: 'notes', route: 'orch', item: 'w/A1' });
  assert.deepEqual(read('/orch/questions.html?from=push#q-1'), { kind: 'questions', route: 'orch', id: 'q-1' });
  assert.deepEqual(read('/orch/notes.html?item=w%2FA1&from=push'), { kind: 'notes', route: 'orch', item: 'w/A1' });
  assert.deepEqual(read('/_hub/settings?from=push#notifications'), { kind: 'hub', hash: '#notifications' });
  assert.deepEqual(read('/_hub/settings#closed'), { kind: 'hub', hash: '#closed' });
  assert.deepEqual(read('/_hub/#rules'), { kind: 'hub', hash: '#rules' });
  assert.equal(viewOf('https://elsewhere.example/orch/', { boards: new Set(['orch']), base }), null);
  for (const url of ['/orch/uploads/1-shot.png', '/orch/api/board', '/learn', '/_hub/kickflip.png', '/sw.js']) assert.equal(read(url), null, url);
  assert.deepEqual(table.filter(([, view]) => mounted(view)).map(([url]) => url),
    ['/orch/', '/orch/#selectedCard=w%2FA1&reply', '/orch/settings.html', '/orch/questions.html#q-1', '/orch/notes.html?item=w%2FA1',
      '/_hub/', '/_hub/settings', '/_hub/settings#rules', '/_hub/#nightly',
      '/orch/prototype-sidebar.html?q=q1&from=push', '/orch/shots-gallery.html', '/learn/', '/learn/lessons/lesson-2.html#top']);
});

// docs/adr/2026-12-30-1900-the-app-makes-no-browser-history.md
test("the router hands the shell each tap on a link to a view, replaces the URL itself for one that only moves the hash, leaves any other link to the browser, and drops a push's mark from the URL of a load, which keeps its state", () => {
  const app = (url, state = null) => {
    const handlers = {};
    const went = [];
    const page = { location: new URL(url), state, hashchanges: 0 };
    // No pushState: a router that adds an entry throws.
    const history = { get state() { return page.state; }, replaceState(next, _, to) { page.state = next; page.location.href = new URL(to, page.location.href).href; } };
    const context = vm.createContext({ Date: PageDate, URL, location: page.location, history,
      HashChangeEvent: class { constructor(type) { this.type = type; } }, dispatchEvent: (e) => { if (e.type === 'hashchange') page.hashchanges++; },
      document: { addEventListener: (type, fn) => { handlers[type] = fn; } } });
    vm.runInContext(fs.readFileSync(new URL('./public/router.js', import.meta.url), 'utf8'), context);
    context.AppRouter.listen({ boards: () => new Set(['orch']), go: (view, href) => { went.push([view.kind, href.replace('https://mac.ts.net', '')]); } });
    const tap = (href) => {
      let taken = false;
      const a = { href: new URL(href, page.location.href).href, target: '', hasAttribute: () => false };
      handlers.click({ defaultPrevented: false, button: 0, target: { closest: () => a }, preventDefault() { taken = true; } });
      return taken;
    };
    return { page, went, tap };
  };

  const board = app('https://mac.ts.net/orch/');
  assert.equal(board.tap('questions.html#q1'), true);
  assert.equal(board.tap('/_hub/'), true);
  assert.deepEqual(board.went, [['questions', '/orch/questions.html#q1'], ['hub', '/_hub/']]);
  assert.equal(board.tap('uploads/1-shot.png'), false);
  assert.equal(board.tap('#selectedCard=w%2FA1'), true);
  assert.deepEqual([board.page.location.href, board.page.hashchanges, board.went.length], ['https://mac.ts.net/orch/#selectedCard=w%2FA1', 1, 2]);

  const cold = app('https://mac.ts.net/orch/questions.html?from=push#q1', { boardPlaces: true });
  assert.deepEqual([cold.page.location.href, cold.page.state], ['https://mac.ts.net/orch/questions.html#q1', { boardPlaces: true }]);
});

// docs/adr/2026-11-16-0514-prototypes-and-visuals-open-in-the-reader-sheet.md
test("a board's prototype or visual page is a card page, which opens in the board's sheet, and no other page is", () => {
  const routerContext = vm.createContext({ Date: PageDate, URL });
  vm.runInContext(fs.readFileSync(new URL('./public/router.js', import.meta.url), 'utf8'), routerContext);
  const { viewOf, isCardPage } = routerContext.AppRouter;
  const boards = new Set(['orch']);
  const card = (url) => isCardPage(viewOf(`https://mac.ts.net${url}`, { boards, base: 'https://mac.ts.net/orch/' }), boards);
  assert.deepEqual(['/orch/prototype-x.html?q=q1&from=push', '/orch/prototype-snooze-2.html', '/orch/visuals/A1/flow-2.html'].map(card), [true, true, true]);
  assert.deepEqual(['/orch/', '/orch/questions.html#q1', '/orch/shots-gallery.html', '/orch/visuals/flow.html', '/learn/prototype-x.html', '/orch/uploads/prototype-x.html'].map(card), [false, false, false, false, false, false]);
});

test("a thread's visual line is a plain link to its card page, so the shell opens it in the sheet and not in a new tab", () => {
  const html = ui.threadMessages([{ ts: ago(1), who: 'claude', kind: 'visual', text: 'Flow', link: 'visuals/A1/flow.html' }]);
  assert.match(html, /<a href="visuals\/A1\/flow\.html">Flow →<\/a>/);
  assert.doesNotMatch(html, /target=/);
});

test('Action needed shows only while the card waits on the owner, as orange words that link to what they act on', () => {
  assert.equal(ui.actionWords({ lane: 'todo', questions: { open: 2, first: 'q1' }, action: null }), '');
  const pick = ui.openWords({ lane: 'todo', action: { kind: 'pick', url: 'https://mac.ts.net/r/prototype-x.html?q=q1', label: 'Prototypes ready: pick an option' } });
  assert.match(pick, /^<a class="card-action card-open-items" href="https:\/\/mac\.ts\.net\/r\/prototype-x\.html\?q=q1"[^>]*>1 open question<\/a>$/);
  assert.doesNotMatch(pick, /target=|chip/);
  assert.match(ui.actionWords({ action: { kind: 'ready', url: 'https://github.com/o/r/pull/7', label: 'Tap Ready on GitHub' } }), /href="https:\/\/github\.com\/o\/r\/pull\/7"[^>]*target="_blank"/);
});

test('a card waiting on your answers reads N open questions, and every other kind reads Action needed, its label saying which', () => {
  const card = (kind, open) => ({ lane: 'todo', questions: { open }, action: { kind, url: '#u', label: 'L' } });
  const word = (kind, open = 3) => `${ui.openWords(card(kind, open))}${ui.actionWords(card(kind, open))}`.replace(/<[^>]*>/g, '');
  assert.equal(word('questions'), '3 open questions');
  assert.equal(word('questions', 1), '1 open question');
  assert.equal(word('pick'), '1 open question');
  // A kind that isn't a question has no open ones beside it here.
  for (const kind of ['script', 'implement', 'close', 'merge', 'ready', 'steps', 'stalled']) assert.equal(word(kind, 0), 'Action needed', kind);
  assert.match(ui.actionWords({ action: { kind: 'merge', url: '#u', label: 'L' } }), /aria-label="Action needed: L"/);
});

test('a thread message shows its text as written, never as markup', () => {
  const html = ui.threadMessages([{ ts: ago(1), who: 'claude', text: '<img src=x onerror=alert(1)> done' }]);
  assert.doesNotMatch(html, /<img/);
  assert.match(text(html), /<img src=x onerror=alert\(1\)> done/);
});

// docs/adr/2026-11-09-1453-orchestrator-messages-replies-and-transcript-text-are-markdown.md
test("the orchestrator's thread message draws as compact markdown, linking refs", () => {
  const items = [{ key: 'site/S54', file: 'site', kind: 'work', ref: 'INT-54', internal: true, repo: null }];
  const html = ui.threadMessages([{ ts: ago(3), who: 'claude', text: 'Landed:\n\n- **INT-54** done\n- `node --test` green' }], ui.linkContext(items, 'site/S54'));
  assert.match(html, /<div class="body md"><p>Landed:<\/p>\s*<ul><li><strong><a href="#selectedCard=site%2FS54"[^>]*>INT-54<\/a><\/strong> done<\/li><li><code>node --test<\/code> green<\/li><\/ul><\/div>/);
});

// docs/adr/2026-11-28-2200-every-thread-message-and-new-strip-row-draws-as-markdown.md
test("the owner's, a handed ask's, Slack's and GitHub's thread messages draw as markdown too, a single newline kept as a line break", () => {
  const bodies = (html) => html.split(/(?=<div class="msg )/).filter((h) => h.startsWith('<div class="msg ')).map((h) => /<div class="body md">(.*?)<\/div>/s.exec(h)?.[1]);
  const html = ui.threadMessages([
    { ts: ago(6), who: 'love', text: 'Fix the header\nthen the footer' },
    { ts: ago(5), who: 'love', text: 'Make it **bold**, use `code`:\n\n- one\n- two' },
    { ts: ago(4), who: 'love', via: 'questions', kind: 'owner-answer', text: 'Question 2 · Which colour?\n→ Red' },
    { ts: ago(3), who: 'love', via: 'ask', kind: 'ask', text: '## Goal\n\n- **ship** it' },
    { ts: ago(2), who: 'love', via: 'slack', by: 'Maya', text: 'Seen *this*?' },
    { ts: ago(1), who: 'Jamie', via: 'github', text: '**theirs**' },
    { ts: ago(0), who: 'claude', text: 'One\ntwo' },
  ]);
  assert.deepEqual(bodies(html), [
    '<p>Fix the header<br>then the footer</p>',
    '<p>Make it <strong>bold</strong>, use <code>code</code>:</p>\n<ul><li>one</li><li>two</li></ul>',
    '<p>Question 2 · Which colour?<br>→ Red</p>',
    '<h2>Goal</h2>\n<ul><li><strong>ship</strong> it</li></ul>',
    '<p>Seen <em>this</em>?</p>',
    '<p><strong>theirs</strong></p>',
    '<p>One<br>two</p>',
  ]);
});

test("markdown keeps a paragraph's lines joined unless asked for breaks, so a notes page's wrapped lines stay one paragraph", () => {
  assert.equal(ui.markdown('one\ntwo'), '<p>one two</p>');
  assert.equal(ui.markdown('one\ntwo', null, { breaks: true }), '<p>one<br>two</p>');
  assert.equal(ui.markdown('> one\n> two', null, { breaks: true }), '<blockquote><p>one<br>two</p></blockquote>');
});

test("a New strip row draws its text as markdown, sent, unsent, another board's question and the hub's rows alike, and the board search marks a word inside bold", () => {
  const sent = ago(1);
  const text = 'Make the **bold** title use `code`\n- keep the list';
  const card = { kind: 'work', id: 'T-3', key: 'w/T-3', ref: 'T-3', isNew: true, created: sent, ask: { eventId: 'a1', askedAt: sent, canEdit: true, text, files: [], state: 'waiting' } };
  const drawn = '<div class="new-msg md"><p>Make the <strong>bold</strong> title use <code>code</code></p>\n<ul><li>keep the list</li></ul></div>';
  const entries = ui.newEntries({ items: [card], merges: [] }, {});
  assert.ok(ui.newStrip(entries).includes(drawn), 'a sent ask');
  assert.ok(ui.newStrip([{ id: 's1', sent, text, files: [], unsent: { sendId: 's1', state: 'sending' } }]).includes(drawn), 'an unsent one');
  assert.ok(ui.newStrip([{ id: 'q1', sent, text, question: { from: { words: '/orch · A1', link: '/orch/#selectedCard=w%2FA1' }, state: 'waiting' } }]).includes(drawn), "another board's question");
  const at = ago(2);
  const to = { route: 'shop', ref: 'T-5', title: 'T', href: '/shop/#selectedCard=items%2FT-5' };
  const rows = [
    { id: 'r1', at, text, via: 'slack', by: 'Maya', reason: 'r', to },
    { id: 'u1', at, text, via: 'hub', by: 'love', reason: 'r', unplaced: true, passed: [], answer: null, places: [], to },
  ];
  const hub = ui.newStrip(rows.map((routed) => ({ id: routed.id, routed })), { label: 'New' });
  assert.equal(hub.split(drawn).length - 1, 2, "the hub's routed and unplaced rows");
  const searched = ui.newStrip(entries, { words: ['bold'] });
  assert.match(searched, /<p>Make the <strong><mark>bold<\/mark><\/strong> title use <code>code<\/code><\/p>/);
  // A word in an entity's text is marked as the reader sees it; a tag's own name or attribute never is.
  assert.equal(ui.markHtml('<p class="strong">a &amp; b <strong>strong</strong></p>', ['& b', 'strong']), '<p class="strong">a <mark>&amp; b</mark> <strong><mark>strong</mark></strong></p>');
  const style = boardCss;
  assert.match(style, /:is\(\.msg \.body, \.new-msg\)\.md \{ white-space: normal; \}/);
});

test("a markdown reply draws as compact markdown in the thread and under an answered question, and an older HTML reply as written", () => {
  const items = [{ key: 'site/S54', file: 'site', kind: 'work', ref: 'INT-54', internal: true, repo: null }];
  const links = ui.linkContext(items, 'site/S54');
  const html = ui.threadMessages([
    { ts: ago(3), who: 'love', text: 'Why?', eventId: 'e1', state: 'replied', reply: { md: '**Because** of INT-54\n\n- one', at: ago(2) } },
    { ts: ago(1), who: 'love', text: 'And?', eventId: 'e2', state: 'replied', reply: { html: '<p>Old <b>HTML</b></p>', at: ago(0) } },
  ], links);
  assert.match(html, /<div class="body md"><p><strong>Because<\/strong> of <a href="#selectedCard=site%2FS54"[^>]*>INT-54<\/a><\/p>\s*<ul><li>one<\/li><\/ul><\/div>/);
  assert.match(html, /<div class="body"><p>Old <b>HTML<\/b><\/p><\/div>/);
  const q = { ...question, state: 'replied', answers: [{ ts: ago(1), choice: 'A', note: '', files: [], reply: { md: '**Kept**' } }] };
  assert.match(ui.questionCard(q, { links }), /<div class="rep md"><div class="muted small">Claude<\/div><p><strong>Kept<\/strong><\/p><\/div>/);
});

// docs/adr/2026-12-23-1840-a-builders-question-and-its-answer-are-status-lines.md
test("a builder's question and its answer draw as orange status lines with their words, a deferred one as left for you, and none is unread or a message", () => {
  const lines = [
    { ts: ago(3), who: 'Claude Opus builder', kind: 'builder-ask', ask: 'ask1', text: 'Stay orange?' },
    { ts: ago(2), who: 'claude', kind: 'builder-answer', ask: 'ask1', text: 'Go quiet.' },
    { ts: ago(1), who: 'claude', kind: 'builder-answer', ask: 'ask2', deferred: true, text: 'Which colour?' },
  ];
  const html = ui.threadMessages(lines, {}, { seenAt: ago(9), more: 0 });
  assert.match(text(html), /^Builder asked: Stay orange\? · \S.* Answered the builder: Go quiet\. · \S.* Left for you: Which colour\? · \S.*$/);
  assert.equal(html.match(/<div class="msg status-line request hub tone-orange"><span class="mark"/g).length, 3);
  assert.doesNotMatch(html, /class="who"|data-unread/);
  assert.deepEqual(plain(ui.unreadStamps(lines, ago(9))), []);
  // Neither counts among the messages Show more hides or shows.
  const said = (h, t) => ({ ts: ago(h), who: 'claude', text: t });
  const long = [said(9, 'One'), said(8, 'Two'), said(7, 'Three'), ...lines];
  assert.doesNotMatch(ui.threadMessages(long, {}, { seenAt: ago(0), more: 0 }), /thread-more/);
});

test("an external session's message is styled apart from the owner's and the orchestrator's", () => {
  const msg = { ts: ago(1), who: 'external', by: 'External session · checkout fix', via: 'ask', kind: 'ask', text: 'Retry checkout', eventId: 'a1' };
  const html = ui.threadMessages([{ ...msg, state: 'waiting' }]);
  assert.match(html, /<div class="msg other"[^>]*>\s*<div class="who">External session · checkout fix<\/div>/);
  assert.ok(html.includes(waitingSince(msg.ts)), 'it waits on pick-up as an ask does');
  assert.doesNotMatch(html, /msg love|msg claude|>You</);
});

// docs/adr/2026-11-14-1700-every-thread-message-has-the-owners-shape-and-its-time-in-a-footer.md
test("every sender's message is its name alone, the body, then a footer with its time", () => {
  const at = ago(1);
  const footer = (name, extra = '') => new RegExp(`<div class="who">${name}</div>[\\s\\S]*<div class="reply muted small msg-foot"><span>${ui.esc(ui.time(at))}</span>${extra}</div>`);
  const draw = (m) => ui.threadMessages([{ ts: at, text: 'Hi', ...m }]);
  assert.match(draw({ who: 'claude' }), footer('Orchestrator'));
  assert.match(draw({ who: 'claude', kind: 'reply', reply: { md: 'ok' } }), footer('Orchestrator'));
  assert.match(draw({ who: 'builder', kind: 'builder-summary' }), footer('Builder'));
  assert.match(draw({ who: 'Claude planner' }), footer('Claude planner'));
  assert.match(draw({ who: 'Jamie', via: 'github' }), footer('Jamie', '<span>·</span><span>GitHub</span>'));
  assert.match(draw({ who: 'Sam', via: 'slack' }), footer('Sam', '<span>·</span><span>Slack</span>'));
  // A reply copied from a task's Slack thread by someone else: a grey .msg.slack headed "<name> · via Slack", with the link.
  const copied = draw({ who: 'love', via: 'slack', by: 'Pete', link: 'https://acme.slack.com/x', eventId: 'e2' });
  assert.match(copied, /<div class="msg slack"[^>]*>\s*<div class="who">Pete · via Slack<\/div>/);
  assert.match(copied, /acme\.slack\.com\/x/);
  assert.doesNotMatch(copied, /msg love|<span>Slack<\/span>/);
  // docs/adr/2026-12-05-1458-comments-on-a-boards-linear-issues-reach-its-tasks.md: a Linear comment reads the same,
  // via Linear; one that woke no one is under its writer's name, its footer Linear.
  assert.match(draw({ who: 'love', via: 'linear', by: 'Ann', link: 'https://linear.app/acme/issue/ENG-1#comment-c1', eventId: 'e4' }), /<div class="msg linear"[^>]*>\s*<div class="who">Ann · via Linear<\/div>/);
  assert.match(draw({ who: 'Ann', via: 'linear' }), footer('Ann', '<span>·</span><span>Linear</span>'));
  // Without a sender it is the owner's own @kickflip: blue, You.
  assert.match(draw({ who: 'love', via: 'slack', link: 'https://acme.slack.com/x', eventId: 'e3' }), /<div class="msg love"[^>]*>\s*<div class="who">You<\/div>/);
  assert.match(draw({ who: 'love', via: 'site', kind: 'item-message', eventId: 'e1', reply: null, state: 'waiting' }), footer('You', `<span>·</span>${waitingSince(at).replace(/[()]/g, '\\$&')}`));
  assert.doesNotMatch(draw({ who: 'claude' }), /waiting/);
  assert.doesNotMatch(draw({ who: 'claude' }), /Orchestrator ·/);
});

// docs/adr/2026-11-24-2300-every-slack-message-on-a-task-waits-on-a-reply.md
test("a Slack message reads waiting or thinking until its reply, which shows in the thread labelled Slack and who it answered", () => {
  const at = ago(2);
  const slack = { ts: at, who: 'love', via: 'slack', by: 'Pete', link: 'https://acme.slack.com/x', eventId: 'e2', kind: 'item-message', text: 'can you look at PR 7' };
  assert.ok(ui.threadMessages([{ ...slack, state: 'waiting' }]).includes(waitingSince(at)));
  assert.match(ui.threadMessages([{ ...slack, state: 'working', since: at }]), /thinking/);
  const replied = ui.threadMessages([{ ...slack, state: 'replied', reply: { at: ago(1), md: 'Posted the review.' } }]);
  const reply = replied.slice(replied.indexOf('reply-msg'));
  assert.match(reply, /<div class="who">Orchestrator<\/div>/);
  assert.match(reply, /<span>·<\/span><span>Slack<\/span><span>·<\/span><span>to Pete<\/span><\/div>/);
  // The owner's own Slack message's reply reads Slack alone; a board message's reply carries no label.
  const own = ui.threadMessages([{ ...slack, by: undefined, state: 'replied', reply: { at: ago(1), md: 'Done.' } }]);
  assert.match(own.slice(own.indexOf('reply-msg')), /<span>Slack<\/span><\/div>/);
  const board = ui.threadMessages([{ ...slack, via: 'site', by: undefined, state: 'replied', reply: { at: ago(1), md: 'Done.' } }]);
  assert.doesNotMatch(board.slice(board.indexOf('reply-msg')), /Slack/);
  // A woken Linear comment's reply, which posts on its issue, reads Linear and who it answered.
  const linear = ui.threadMessages([{ ...slack, via: 'linear', by: 'Ann', state: 'answered', reply: { at: ago(1), md: 'Fixed.' } }]);
  assert.match(linear.slice(linear.indexOf('reply-msg')), /<span>Linear<\/span><span>·<\/span><span>to Ann<\/span><\/div>/);
});

// [Every outgoing post of a task goes through one seam](../docs/adr/2026-12-09-0855-every-outgoing-post-of-a-task-goes-through-one-seam.md)
test('a reply that went outside reads where, its posted time and a link to it in its footer', () => {
  const slack = { ts: ago(3), who: 'love', via: 'slack', by: 'Pete', link: 'https://acme.slack.com/x', eventId: 'e2', kind: 'item-message', text: 'kickflip, look at PR 7', state: 'replied' };
  const posted = { source: 'slack', at: new Date(Date.parse(ago(1))).toISOString(), link: 'https://acme.slack.com/archives/D2/p2' };
  const footer = (html) => html.slice(html.indexOf('reply-msg')).match(/<div class="reply muted small msg-foot">.*?<\/div>/)[0];
  const stamped = footer(ui.threadMessages([{ ...slack, reply: { at: ago(2), md: 'Looking.', posted } }]));
  assert.match(stamped, /<span><a href="https:\/\/acme\.slack\.com\/archives\/D2\/p2">Posted to Slack · [^<]+ ↗<\/a><\/span><span>·<\/span><span>to Pete<\/span>/);
  assert.doesNotMatch(stamped, /<span>Slack<\/span>/, 'the stamp takes the place of the bare label');
  // A GitHub issue reply is stamped as one; a stamp with no link reads without the arrow.
  const github = footer(ui.threadMessages([{ ...slack, via: 'github', by: 'ann', reply: { at: ago(2), md: 'Fixed.', posted: { source: 'github', at: posted.at } } }]));
  assert.match(github, /<span>Posted to GitHub · [^<↗]+<\/span><span>·<\/span><span>to ann<\/span>/);
});

test('a time reads the time only today and the date and time on another day', () => {
  const now = new Date(2026, 10, 14, 15, 0);
  assert.equal(ui.time(new Date(2026, 10, 14, 14, 28).toISOString(), now), '2:28 pm');
  assert.equal(ui.time(new Date(2026, 10, 13, 14, 28).toISOString(), now), '11/13, 2:28 pm');
});

test('a thread names who wrote each message and where', () => {
  const html = ui.threadMessages([
    { ts: ago(2), who: 'Jamie', via: 'github', text: 'Looks good' },
    { ts: ago(1), who: 'love', via: 'site', text: 'Ship it', eventId: 'e1', reply: null },
  ]);
  assert.match(text(html), /^Jamie Looks good \S.* · GitHub You Ship it \S.* · waiting… \(1h\)$/);
  assert.equal(text(ui.threadMessages([])), 'No messages here yet.');
});

const question = {
  id: 'q1', source: 'Triage', question: 'Keep <it>?', state: 'open', answers: [],
  options: [{ id: 'A', label: 'Keep' }, { id: 'B', label: 'Drop', recommended: true, detail: 'Saves a step' }],
};

test('a question card marks the recommended option', () => {
  const opts = options(ui.questionCard(question));
  assert.deepEqual(opts.map((o) => text(o)), ['A. Keep', 'B. Drop recommended Saves a step']);
  assert.match(text(ui.questionCard(question)), /Keep <it>\?/);
});

test('a question card badges the existing option, which can also be recommended', () => {
  const q = { ...question, options: [{ id: 'A', label: 'Keep', existing: true, recommended: true }, { id: 'B', label: 'Drop' }] };
  assert.deepEqual(options(ui.questionCard(q)).map((o) => text(o)), ['A. Keep recommended existing', 'B. Drop']);
  assert.match(ui.questionCard(q), /<span class="exist">existing<\/span>/);
});

// docs/adr/2026-11-09-1500-a-questions-descriptions-are-markdown-and-its-text-is-one-brief-line.md
test("a question's context and an option's detail draw as markdown, its text stays plain", () => {
  const md = { ...question, question: 'Use **it**?', context: 'Why:\n\n- one\n- two\n\n## Head', options: [{ id: 'A', label: 'Keep', detail: 'Use `x` and **bold**' }] };
  const html = ui.questionCard(md);
  assert.match(html, /<div class="ctx"><p>Why:<\/p>\s*<ul><li>one<\/li>/);
  assert.match(html, /<div class="det">.*<code>x<\/code>.*<strong>bold<\/strong>/);
  assert.match(html, /<h3>Use \*\*it\*\*\?<\/h3>/);
  assert.match(ui.questionCard({ ...md, state: 'resolved', answers: [] }), /<div class="ctx"><p>Why:<\/p>/);
});

// docs/adr/2026-11-04-2200-overnight-triage-suggests-your-earlier-answers.md
test('a question card pre-checks its suggested option, with a blue Orchestrator choice line under its label giving the reason, else the earlier answer it came from', () => {
  const suggested = { ...question, suggested: { option: 'A', task: '#186', answer: 'Keep, nothing floats over a question.' } };
  const opts = options(ui.questionCard(suggested));
  const checked = (html) => options(html).map((o) => /\bchecked>/.test(o));
  assert.deepEqual(opts.map((o) => text(o)), ['A. Keep Orchestrator choice: you answered this on #186: "Keep, nothing floats over a question."', 'B. Drop recommended Saves a step']);
  assert.doesNotMatch(opts[0], /chip/);
  assert.match(opts[0], /<span class="lbl">A\. Keep<\/span><div class="suggested-why">Orchestrator choice: /);
  const links = ui.linkContext([{ key: 'w/A1', file: 'w', id: 'A1', ref: '#186' }], null);
  assert.match(options(ui.questionCard(suggested, { links }))[0], /<div class="suggested-why">Orchestrator choice: you answered this on <a [^>]*>#186<\/a>: /);
  const reasoned = { ...suggested, suggested: { ...suggested.suggested, reason: 'It is the same trade-off as <b>#186</b>.' } };
  assert.match(options(ui.questionCard(reasoned))[0], /<div class="suggested-why">Orchestrator choice: It is the same trade-off as &lt;b&gt;#186&lt;\/b&gt;\.<\/div>/);
  assert.deepEqual(checked(ui.questionCard(suggested)), [true, false]);
  assert.deepEqual(checked(ui.questionCard(suggested, { draft: { choice: 'B' } })), [false, true]);
  const answered = { ...suggested, state: 'open', answers: [{ ts: ago(1), choice: 'B', note: '', reply: null }] };
  assert.deepEqual(checked(ui.questionCard(answered)), [false, true]);
  assert.equal(ui.choiceOf(suggested, {}), 'A');
  assert.equal(ui.choiceOf(answered, {}), 'B');
  assert.equal(ui.choiceOf(question, {}), null);
  assert.equal(ui.choiceOf(suggested, { choice: null }), null, 'a cleared pick stays cleared, not the suggestion');
  assert.equal(ui.choiceOf(answered, { choice: null }), null);
});

test("a sent question, waiting on Claude, replied to or resolved, draws as the green Resolved card, numbered, locked at its pick, with a plain Resolved badge and no reopen", () => {
  const sent = (state) => ui.questionCard({ ...question, state, answers: [{ ts: ago(1), choice: 'B', note: '', reply: null }] }, { n: 3 });
  for (const state of ['answered', 'replied', 'resolved']) {
    const html = sent(state);
    assert.match(html, /^<section class="q resolved" id="q1"/);
    assert.match(html, /<span class="muted small"><b class="q-n">Question 3<\/b> · Triage<\/span><span class="chip tone-ready">✓ Resolved<\/span>/);
    assert.match(html, /<div class="sent-line">Sent\.<\/div>/);
    assert.doesNotMatch(html, /<button|data-reopen|reopen/i);
    assert.doesNotMatch(html, /<textarea|data-proto|waiting…/);
    assert.match(html, /value="B" checked disabled/);
  }
  assert.doesNotMatch(ui.questionCard({ ...question, state: 'resolved', resolved: 'Replaced by q9' }), /sent-line/, 'one resolved with no answer sent says nothing of sending');
  assert.equal(ui.isSent({ state: 'open' }), false);
});

// docs/adr/2026-11-13-0130-a-questions-added-line-is-stored-and-stays-in-the-thread.md
test('a Questions added line is orange exactly while the sheet lists its question as open, in each state a question can have', () => {
  const q = { id: 'q1', topic: 'item:w/A1', question: 'Which?' };
  const at = (hour) => `2026-11-12T${hour}:00:00Z`;
  const event = (kind, data, more = {}) => ({ id: `${kind}-1`, ts: at(11), kind, data: { key: 'w/A1', ...data }, reply: null, ...more });
  const resolved = { ...q, resolved: 'Settled', resolved_at: at(12) };
  /** @type {Record<string, [object, any[]]>} */
  const cases = {
    open: [q, []],
    answered: [q, [event('owner-answer', { id: 'q1', choice: 'A' })]],
    replied: [q, [event('owner-answer', { id: 'q1', choice: 'A' }, { reply: { at: at(12), md: 'Yes.' } })]],
    'prototype asked': [q, [event('prototype-request', { question: 'q1' })]],
    'grill asked': [q, [event('grill-more', { question: 'q1' })]],
    resolved: [resolved, []],
  };
  const lines = [{ ts: at(10), who: 'claude', kind: 'hub', line: 'questions-added', text: '1 question added', link: 'questions.html#q1', questions: ['q1'] }];
  for (const [name, [item, events]] of Object.entries(cases)) {
    const line = threadOf('w/A1', { lines, events, owner: { items: [item] } }).find((m) => m.line === 'questions-added');
    const view = ownerQuestion(item, events.filter((e) => e.kind === 'owner-answer'), events.filter((e) => e.kind !== 'owner-answer'));
    assert.equal(line.open, !ui.isSent(view), name);
    assert.equal(line.open, name === 'open', name);
    assert.equal(line.tone === 'orange', name === 'open', name);
  }
});

const drawnCards = (html) => html.split('<article class="drawn-option"').slice(1).map(beforeComposer);
const frames = (html) => [...html.matchAll(/<iframe src="([^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));

// docs/adr/2026-11-05-1302-a-questions-prototypes-open-in-a-full-page-viewer.md
test("a question on a prototype page shows plain options and one View prototypes button that opens its viewer, with no design framed in the question", () => {
  const proto = ui.questionCard({ ...question, url: 'prototype-hub-snooze.html?q=q1#top' }, { draft: { choice: 'B' } });
  assert.deepEqual(frames(proto), []);
  assert.doesNotMatch(proto, /class="drawn-option|See the prototypes|target="_blank"/);
  assert.equal((proto.match(/<a class="button proto-view" href="prototype-hub-snooze\.html\?q=q1#top">View prototypes<\/a>/g) || []).length, 1);
  assert.deepEqual(options(proto).map((o) => /\bchecked>/.test(o)), [false, true]);
  assert.deepEqual(options(proto).map((o) => text(o)), ['A. Keep', 'B. Drop recommended Saves a step']);
  assert.ok(proto.indexOf('View prototypes') < proto.indexOf('<label class="opt">'));
  context.location = { origin: 'https://mac.tail.ts.net', href: 'https://mac.tail.ts.net/orch/' };
  try {
    const absolute = ui.questionCard({ ...question, url: 'https://mac.tail.ts.net/orch/prototype-hub-snooze.html?q=q1' });
    assert.match(absolute, /<a class="button proto-view" href="https:\/\/mac\.tail\.ts\.net\/orch\/prototype-hub-snooze\.html\?q=q1">View prototypes<\/a>/);
    const elsewhere = ui.questionCard({ ...question, url: 'https://elsewhere.example/orch/prototype-hub-snooze.html?q=q1' });
    assert.doesNotMatch(elsewhere, /View prototypes/);
    assert.match(elsewhere, /target="_blank"/);
  } finally { context.location = { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }; }
});

test('an option with nothing to see draws its boxes and arrows, coloured by meaning, and what it means in practice', () => {
  const drawn = {
    ...question, url: 'prototype-seams.html?q=q1',
    options: [
      { id: 'A', label: 'One registry', diagram: [[{ text: 'Poll' }, { text: 'Wake', to: [0] }], [{ text: 'boards.mjs', tone: 'info' }, { text: 'Unused', tone: 'quiet' }]], practice: ['A new feature asks INT-54.'] },
      { id: 'B', label: 'Keep it', diagram: [[{ text: 'Each <own> read', tone: 'danger' }]], practice: ['Nothing to build.', 'Each feature forgets a kind.'] },
    ],
  };
  const html = ui.questionCard(drawn, { links: ui.linkContext(boardItems, null, { base: './' }) });
  const [a, b] = drawnCards(html);
  assert.deepEqual(frames(html), []);
  assert.deepEqual([...a.matchAll(/<div class="flow-box([^"]*)">([^<]*)<\/div>/g)].map((m) => [m[2], m[1].trim()]),
    [['Poll', ''], ['Wake', ''], ['boards.mjs', 'in tone-info'], ['Unused', 'in tone-quiet']]);
  assert.equal((a.match(/<line /g) || []).length, 3);
  assert.match(text(a), /In practice A new feature asks INT-54 \.$/);
  assert.deepEqual(anchors(a), [['./#selectedCard=site%2FS54', 'INT-54', false]]);
  assert.match(b, /<div class="flow-box tone-danger">Each &lt;own&gt; read<\/div>/);
  assert.match(text(b), /In practice Nothing to build\. Each feature forgets a kind\.$/);
  assert.match(html, /<a class="button proto-view" href="prototype-seams\.html\?q=q1">View prototypes<\/a>/);
});

test("a question's link opens in place on this hub, and outside the board anywhere else", () => {
  context.location = { origin: 'https://mac.tail.ts.net', href: 'https://mac.tail.ts.net/orch/' };
  try {
    assert.doesNotMatch(ui.questionCard({ ...question, url: 'https://mac.tail.ts.net/orch/plan.html?item=w%2FA1' }), /target="_blank"/);
  } finally { context.location = { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }; }
  const linear = ui.questionCard({ ...question, url: 'https://linear.app/acme/issue/INT-1' });
  assert.match(linear, /href="https:\/\/linear\.app\/acme\/issue\/INT-1" target="_blank"/);
  assert.match(linear, /target="_blank" rel="noopener">INT-1 <svg class="link-arrow"[^>]*>[^]*<\/svg><\/a>/);
});

// docs/adr/2026-12-05-1657-a-request-from-a-question-settles-it-on-the-tap.md
test('a question the owner sent to a prototype or the grill reads settled: the resolved card naming the request, locked at the pick it sent, with its note', () => {
  for (const [kind, words] of [['prototype-request', 'Prototype requested'], ['grill-more', 'Grill requested']]) {
    const asked = { ...question, state: 'requested', request: { id: 'r1', kind, ts: ago(1), note: 'On a phone', choice: question.options[0].id } };
    assert.equal(ui.isSent(asked), true);
    const html = ui.questionCard(asked);
    assert.match(html, /^<section class="q resolved" id="q1"/);
    assert.match(text(html), new RegExp(`✓ Resolved.*${words}\\.`));
    assert.doesNotMatch(html, /data-proto|<textarea|try-spin|it-spinner|pr-busy/);
    assert.equal((html.match(/<input [^>]*disabled/g) || []).length, question.options.length);
    assert.match(html, new RegExp(`value="${question.options[0].id}" checked disabled`));
    assert.match(text(html), /On a phone/);
  }
});

// docs/adr/2026-11-03-1803-a-question-asked-for-a-prototype-is-resolved.md
test('an open question has its Prototype on and nothing locked, a resolved one has no Prototype; a confirm opens the viewer on its one option and says why it is asked', () => {
  assert.match(ui.questionCard(question), /<button type="button" class="req" data-proto="q:q1" aria-label="Ask for a prototype instead" title="Ask for a prototype instead">/);
  assert.doesNotMatch(ui.questionCard(question), /disabled|pr-busy|try-spin|it-spinner/);
  assert.doesNotMatch(ui.questionCard({ ...question, state: 'resolved' }), /data-proto/);
  // docs/adr/2026-11-15-0730-each-question-has-the-threads-request-row.md: under the note box, the thread
  // reply's row: Prototype, Grill and Visual, the attach icon inside the note box.
  const card = ui.questionCard(question);
  assert.match(card, /<div class="dz"><textarea class="note"[^>]*><\/textarea><button[^>]*data-paste[^>]*>Paste<\/button><label class="attach"[\s\S]*<div class="dz-hint"/);
  // docs/adr/2026-12-05-2345-a-drafted-text-box-holds-20000-characters.md
  assert.match(card, /<textarea class="note"[^>]* maxlength="20000"/);
  assert.ok(card.includes(`<div class="note-tools"><div class="pending-files" data-files></div>${ui.requestRow('q:q1', { protoLabel: 'Ask for a prototype instead' })}</div>`));
  assert.deepEqual([...ui.requestRow('q:q1').matchAll(/data-(proto|grill|visual|review|research|attach)/g)].map((m) => m[1]), ['grill', 'proto', 'visual']);
  assert.match(ui.requestRow('q:q1'), /^<span class="request-row">/);
  // Each word carries its key hint, ⌥ on a Mac and Alt+ elsewhere (threads.css shows it where there is a keyboard).
  assert.doesNotMatch(ui.requestRow('q:q1'), /data-quick|What's left/);
  // Each word is in its own span that wraps, beside the hint (threads.css .req-word).
  assert.match(ui.requestRow('q:q1'), /<span class="req-word">Grill<\/span><span class="key-hint" aria-hidden="true">(⌥|Alt\+)G<\/span>/);
  // docs/adr/2026-12-22-1135-only-grill-prototype-and-visual-are-the-owners-buttons.md: Review and Research have no
  // button and no key.
  assert.doesNotMatch(ui.requestRow('q:q1'), /Review|Research|(⌥|Alt\+)[RS]</);
  assert.equal(ui.requestOf({ hasAttribute: (a) => a === 'data-visual' }), 'visual');
  for (const code of ['KeyR', 'KeyS']) assert.equal(ui.keyedRequest({ altKey: true, code }, { querySelector: () => ({}) }), null, code);
  // Alt+letter presses its word's button within a scope: not with Ctrl or ⌘, not a button that is disabled or absent.
  const grill = { disabled: false };
  const scope = { querySelector: (sel) => ({ 'button[data-grill]': grill, 'button[data-visual]': { disabled: true } })[sel] ?? null };
  assert.equal(ui.keyedRequest({ altKey: true, code: 'KeyG' }, scope), grill);
  assert.equal(ui.keyedRequest({ altKey: true, code: 'KeyL' }, scope), null);
  assert.equal(ui.keyedRequest({ altKey: true, ctrlKey: true, code: 'KeyG' }, scope), null);
  assert.equal(ui.keyedRequest({ code: 'KeyG' }, scope), null);
  assert.equal(ui.keyedRequest({ altKey: true, code: 'KeyA' }, scope), null);

  const confirm = { ...question, id: 'c1', question: 'Is this it?', url: 'prototype-search.html?q=c1', options: [{ id: 'B', label: 'Icon' }], round: 1, confirm_of: 'q1' };
  const open = ui.questionCard(confirm);
  assert.match(open, /<a class="button proto-view" href="prototype-search\.html\?q=c1&amp;variant=B">View prototypes<\/a>/);
  assert.doesNotMatch(open, /pr-open|Open the prototype/);
  assert.match(text(open), /A pick with a note gets a one-option confirm once Claude has updated the option\./);
  assert.deepEqual(frames(open), []);
  assert.doesNotMatch(ui.questionCard({ ...confirm, state: 'answered', answers: [{ ts: ago(1), choice: 'B', note: '', reply: null }] }), /one-option confirm/);
  assert.doesNotMatch(ui.questionCard({ ...confirm, url: 'prototype-search.html?q=c1', confirm_of: undefined }), /pr-open|one-option confirm/);
});

test('a resolved question is read-only: its pick checked and locked, no note box or Prototype, how it was resolved and when it was acted on, and the note said once', () => {
  const at = new Date(NOW - 3 * 3600_000).toISOString();
  const answer = { ts: new Date(NOW - 4 * 3600_000).toISOString(), choice: 'B', note: 'Drop it, it is noise', files: [], reply: null, acted: true };
  const html = ui.questionCard({ ...question, state: 'resolved', resolved: 'Kept it', resolved_at: at, answers: [answer], reask: null });
  assert.match(text(html), /Kept it\. acted on 3h ago ?\./);
  assert.doesNotMatch(html, /A new answer reopens it|<textarea|data-proto|<details/);
  assert.deepEqual([...html.matchAll(/<input [^>]*>/g)].map((m) => [/value="(\w)"/.exec(m[0])[1], /\bchecked\b/.test(m[0]), /\bdisabled\b/.test(m[0])]), [['A', false, true], ['B', true, true]]);
  assert.equal(html.split('Drop it, it is noise').length, 2, 'the note shows once');
  assert.doesNotMatch(text(html), /You · [^]*B\. Drop/, 'the pick is the checked option, not said again');
  assert.match(html, /<span class="chip tone-ready">✓ Resolved<\/span>/);
  assert.doesNotMatch(html, /re-ask requested/);
  const pending = ui.questionCard({ ...question, state: 'resolved', resolved: 'Kept it', resolved_at: at, answers: [answer], reask: { id: 'r1', ts: new Date(NOW).toISOString() } });
  assert.match(text(pending), /re-ask requested/);
});

test("a resolved question keeps Claude's reply under the note, and one with no answer shows no answer box", () => {
  const answer = { ts: new Date(NOW).toISOString(), choice: 'A', note: '', files: [], reply: { html: '<p>Done that.</p>' }, acted: true };
  const html = ui.questionCard({ ...question, state: 'resolved', resolved: 'Kept it', answers: [answer] });
  assert.match(text(html), /Claude Done that\./);
  assert.doesNotMatch(text(html), /acted on/, 'with no resolved_at it says no time');
  assert.doesNotMatch(ui.questionCard({ ...question, state: 'resolved', resolved: 'Kept it' }), /class="ans/);
});

const shot = { name: 'shot.png', url: 'uploads/1-shot.png', type: 'image/png', size: 3 };
const log = { name: '<b>build</b>.log', url: 'uploads/2-build-.log', type: 'text/plain', size: 9 };

test('a thread message shows an image as a thumbnail that opens the file, and any other file as a named link', () => {
  const html = ui.threadMessages([{ ts: ago(1), who: 'love', via: 'site', text: '', files: [shot, log], eventId: 'e1', reply: null }]);
  assert.match(html, /<a class="file-thumb" href="uploads\/1-shot\.png"[^>]*><img src="uploads\/1-shot\.png"/);
  assert.match(html, /<a class="file-link" href="uploads\/2-build-\.log"[^>]*>&lt;b&gt;build&lt;\/b&gt;\.log<\/a>/);
  assert.doesNotMatch(html, /<b>/);
});

test('an attachment that is not an upload gets no link', () => {
  const html = ui.attachments([{ name: 'x', url: 'javascript:alert(1)', type: 'image/png' }]);
  assert.doesNotMatch(html, /href|src=/);
  assert.equal(text(html), 'x');
});

test("a question's answer history shows the answer's files", () => {
  const answered = { ...question, state: 'answered', answers: [{ ts: ago(1), choice: 'A', note: 'see', files: [shot], reply: null }] };
  assert.match(ui.answerHistory(answered), /<img src="uploads\/1-shot\.png"/);
});

test('a pending upload shows its progress and a remove button naming the file', () => {
  const html = ui.pendingFiles([{ id: 'f1', name: 'a.pdf', type: 'application/pdf', status: 'uploading', progress: 0.5 }, { id: 'f2', name: 'big.mov', type: 'video/quicktime', status: 'error', error: 'Over 20 MB' }]);
  assert.match(html, /aria-valuenow="50"/);
  assert.match(html, /data-unattach="f1" aria-label="Remove a\.pdf"/);
  assert.match(text(html), /big\.mov Over 20 MB/);
});

test("a thread's Done is the box's second send button, on ⌥↵, never disabled, and orange while a card waits only on it", () => {
  const done = (it) => { const html = ui.doneButton(it); return [text(html), /disabled/.test(html), /data-nth="1"/.test(html), /data-confirm="finish"/.test(html)]; };
  assert.deepEqual(done({ key: 'w/T-3', kind: 'work', finishable: true }).slice(1), [false, true, true]);
  assert.match(text(ui.doneButton({ key: 'w/T-3', kind: 'work' })), /^Done/);
  assert.match(ui.doneButton({ key: 'w/A1', kind: 'work', finishable: true }), /^<button type="submit" data-nth="1" data-confirm/);
  assert.match(ui.doneButton({ key: 'w/A1', kind: 'work', finishable: true, action: { kind: 'close' } }), /^<button type="submit" data-nth="1" class="closes"/);
});

// docs/adr/2026-12-21-0400-enter-sends-and-shift-enter-adds-a-line.md
test('with a keyboard Enter presses the first send button and Shift+Enter none; ⌥↵ the second, ⌘↵ and Ctrl+↵ the first', () => {
  const form = { querySelector: (sel) => Number(/data-nth="(\d)"/.exec(sel)[1]) };
  const press = (ev) => ui.keyedSend({ key: 'Enter', ...ev }, form);
  const all = () => [{}, { shiftKey: true }, { altKey: true }, { metaKey: true }, { ctrlKey: true }, { isComposing: true }, { keyCode: 229 }, { repeat: true }].map(press);
  context.matchMedia = (q) => ({ matches: q === '(hover: hover) and (pointer: fine)' });
  try {
    assert.deepEqual(all(), [0, null, 1, 0, 0, null, null, null]);
    context.matchMedia = () => ({ matches: false });
    assert.deepEqual(all(), [null, null, 1, 0, 0, null, null, null], 'without a keyboard, Return adds a line');
  } finally {
    delete context.matchMedia;
  }
  assert.match(ui.sendButton('Reply', 0), /<span class="key-hint" aria-hidden="true">↵<\/span>/);
});

// docs/adr/2026-11-15-0840-the-open-card-rows-start-at-its-links-and-drop-status-review-and-ci.md
test("the open card's details list ends with its GitHub link while its PR is open; Notes has no summary or button, and a ready card's Start is filled orange", () => {
  const app = vm.createContext({ Date: PageDate, document: { addEventListener() {} }, CSS: { escape: (s) => s }, matchMedia: () => ({ matches: false }) });
  for (const file of ['ui-icon-text.js', 'ui.js', 'ui-sheet.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-card-links.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), app);
  const clicks = [], later = [];
  const B = { $: () => ({ addEventListener() {}, removeEventListener() {} }), atUnmount() {}, keepSheet() {}, alive: () => false, on: (el, type, fn) => { if (type === 'click') clicks.push(fn); }, later: (ms, fn) => later.push([ms, fn]), store: {}, state: { board: { items: [] }, mainPull: { open: false } }, seen: {}, thread: () => '', heldChip: () => null, sendChips() {}, links: (key) => app.BoardUI.linkContext([], key) };
  takeParts(app, B);
  vm.runInContext(fs.readFileSync(new URL('./public/app-cards.js', import.meta.url), 'utf8'), app);
  const open = { ...workCard, pr: null, prs: [], reviewers: [], key: 'w/A1', action: null, deps: [], manualSteps: [], kind: 'work', holdable: true, hasNotes: true, notes: 'Old short note', summary: 'A stored summary' };
  const rows = (it) => [...B.detail(it).matchAll(/<dt[^>]*>(.*?)<\/dt><dd[^>]*>(.*?)<\/dd>/g)].map(([, k, v]) => [text(k), text(v)]);
  const pushed = { ...open, ref: 'INT-12', next: 'merge INT-12 into main', branch: 'INT-12', pushed: { branch: 'INT-12', at: new Date(NOW - 25 * 60_000).toISOString(), host: 'gitlab.com' } };
  assert.deepEqual(rows(pushed), [['Tags', '+ Add tag'], ['Related to', '+ Add link'], ['Blocked by', '+ Add blocker'], ['Blocks', '+ Add task'], ['Branch', 'INT-12'], ['Next', 'merge INT-12 into main'], ['Links', 'Pushed INT-12 to gitlab.com · 25m ago']]);
  assert.doesNotMatch(B.detail(pushed), /github\.com|gitlab\.com\/|<button[^>]*data-copy/);
  // Notes is a button at the end of the workflow row, after Block, and has no ↗.
  assert.match(B.detail(open), /<div class="action-row workflow">.*<a class="button" href="notes\.html\?item=w%2FA1">Notes<\/a><\/div>/s);
  assert.match(B.detail({ ...open, pr: openPR, prs: [openPR] }), /target="_blank"[^>]*>Review on GitHub <svg[^>]*link-arrow/);
  const copied = [];
  app.navigator = { clipboard: { writeText: async (t) => { copied.push(t); } } };
  const link = { dataset: { copyBranch: 'INT-12' }, textContent: 'Pushed INT-12 to gitlab.com · 25m ago', isConnected: true };
  B.state.board.items = [pushed];
  let prevented = false;
  for (const fn of clicks) fn({ target: { closest: (sel) => (sel === '[data-copy-branch]' ? link : null) }, preventDefault: () => { prevented = true; } });
  assert.deepEqual([copied, link.textContent, prevented], [['INT-12'], 'Copied the branch name', true]);
  later.at(-1)[1]();
  assert.equal(link.textContent, 'Pushed INT-12 to gitlab.com · 25m ago');
  assert.deepEqual(rows(open), [['Tags', '+ Add tag'], ['Related to', '+ Add link'], ['Blocked by', '+ Add blocker'], ['Blocks', '+ Add task'], ['Next', 'Waiting for PR reviewers']]);
  assert.doesNotMatch(B.detail(open), /Old short note|A stored summary|view more|<summary[^>]*>Notes/);
  assert.doesNotMatch(B.detail({ ...open, hasNotes: false }), /Notes|notes\.html/);
  const install = { url: 'https://m/app.apk', older: false };
  const pr = { state: 'OPEN', url: 'https://github.com/o/r/pull/1' };
  for (const hasNotes of [false, true]) {
    for (const build of [null, install]) {
      for (const state of ['OPEN', 'MERGED', 'CLOSED']) {
        const it = { ...open, hasNotes, install: build, pr: { ...pr, state }, prs: [{ ...pr, state }] };
        assert.deepEqual(rows(it).filter(([label]) => label === 'Links'), state === 'OPEN' ? [['Links', 'Review on GitHub']] : [], 'a build has no link here: its button opens it');
        assert.match(B.detail(it), state === 'OPEN' ? /<dd class="external-links">[^]*<\/dd><\/dl>/ : /<dd>Waiting for PR reviewers<\/dd><\/dl>/);
        assert.doesNotMatch(B.detail(it), /action-row external/);
      }
    }
  }
});

// docs/adr/2026-11-15-0840-the-open-card-rows-start-at-its-links-and-drop-status-review-and-ci.md
test("an open PR's card reads its merge state in a Merge row, after the card links and Risk and before Branch, with no CI or Review row; an unread merge state draws no row", () => {
  const app = vm.createContext({ Date: PageDate, document: { addEventListener() {} }, CSS: { escape: (s) => s }, matchMedia: () => ({ matches: false }) });
  for (const file of ['ui-icon-text.js', 'ui.js', 'ui-sheet.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-card-links.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), app);
  const B = { $: () => ({ addEventListener() {}, removeEventListener() {} }), atUnmount() {}, keepSheet() {}, on() {}, later() {}, store: {}, state: { board: { items: [] } }, seen: {}, thread: () => '', heldChip: () => null, sendChips() {}, links: (key) => app.BoardUI.linkContext([], key) };
  takeParts(app, B);
  vm.runInContext(fs.readFileSync(new URL('./public/app-cards.js', import.meta.url), 'utf8'), app);
  const rows = (it) => [...B.detail(it).matchAll(/<dt[^>]*>(.*?)<\/dt><dd[^>]*>(.*?)<\/dd>/g)].map(([, k, v]) => [text(k), text(v)]);
  const pr = { ...openPR, mergeStateStatus: 'BLOCKED', reviewDecision: 'REVIEW_REQUIRED', checks: { state: 'fail', fail: 2 } };
  const card = { ...workCard, key: 'w/A1', ref: 'A1', lane: 'review', action: null, deps: [], kind: 'work', pr, prs: [pr], reviewers: ['Jamie'], review: { Jamie: { state: 'approved' } },
    related: [{ key: 'w/A2', ref: 'A2' }], risk: 'medium', branch: 'A1', manualSteps: ['Restart the hub'] };
  assert.deepEqual(rows(card).map(([label]) => label), ['Tags', 'Related to', 'Blocked by', 'Blocks', 'Risk', 'Merge', 'Branch', 'Manual steps', 'Next', 'Links']);
  assert.deepEqual(rows(card).find(([label]) => label === 'Merge'), ['Merge', 'blocked']);
  for (const unread of [{ ...pr, mergeStateStatus: undefined }, { ...pr, mergeStateStatus: undefined, reviewDecision: undefined, checks: null }]) {
    assert.deepEqual(rows({ ...card, pr: unread, prs: [unread] }).map(([label]) => label), ['Tags', 'Related to', 'Blocked by', 'Blocks', 'Risk', 'Branch', 'Manual steps', 'Next', 'Links']);
  }
  for (const state of ['MERGED', 'CLOSED']) assert.equal(rows({ ...card, pr: { ...pr, state }, prs: [{ ...pr, state }] }).some(([label]) => label === 'Merge'), false);
});

test("collapsing the card the URL selects drops its selectedCard; collapsing any other card leaves the URL alone", () => {
  const app = vm.createContext({ Date: PageDate, document: { addEventListener() {} }, CSS: { escape: (s) => s }, matchMedia: () => ({ matches: false }), location: { hash: '' } });
  for (const file of ['ui-icon-text.js', 'ui.js', 'ui-sheet.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-card-links.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), app);
  const saved = [];
  const B = { $: () => ({ addEventListener() {}, removeEventListener() {} }), atUnmount() {}, keepSheet() {}, on() {}, later() {}, root: { contains: () => true },
    store: { set() {} }, state: { board: { items: [] }, openItems: new Set(['w/A', 'w/B']) }, seen: {}, thread: () => '', heldChip: () => null, sendChips() {}, forgetThread() {},
    links: (key) => app.BoardUI.linkContext([], key), saveFragment: (changes) => saved.push(changes) };
  takeParts(app, B);
  app.AppRouter = { fragmentOf: () => ({ selectedCard: 'w/A' }) };
  vm.runInContext(fs.readFileSync(new URL('./public/app-cards.js', import.meta.url), 'utf8'), app);
  const collapse = (key) => app.BoardUI.setFold({ matches: () => true, open: true, dataset: { key } }, false);
  collapse('w/B');
  assert.deepEqual(saved, []);
  collapse('w/A');
  assert.equal(JSON.stringify(saved), '[{"selectedCard":null}]');
  assert.deepEqual([...B.state.openItems], []);
});

test("a card with a worktree opens it in VS Code from its Links line, live on the host and muted with a tooltip off it",() => {
  const app = vm.createContext({ Date: PageDate, document: { addEventListener() {} }, CSS: { escape: (s) => s }, matchMedia: () => ({ matches: false }) });
  for (const file of ['ui-icon-text.js', 'ui.js', 'ui-sheet.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-card-links.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), app);
  const B = { $: () => ({ addEventListener() {}, removeEventListener() {} }), atUnmount() {}, keepSheet() {}, on() {}, later() {}, store: {}, state: { board: { items: [], onHost: true } }, seen: {}, thread: () => '', heldChip: () => null, sendChips() {}, links: (key) => app.BoardUI.linkContext([], key) };
  takeParts(app, B);
  vm.runInContext(fs.readFileSync(new URL('./public/app-cards.js', import.meta.url), 'utf8'), app);
  const rows = (it) => [...B.detail(it).matchAll(/<dt[^>]*>(.*?)<\/dt><dd[^>]*>(.*?)<\/dd>/g)].map(([, k, v]) => [text(k), text(v)]);
  const open = { ...workCard, pr: null, prs: [], reviewers: [], key: 'w/A1', action: null, deps: [], manualSteps: [], kind: 'work', holdable: true, hasNotes: true, worktree: '/Users/me/.claude/kickflip/worktrees/A 1' };
  assert.deepEqual(rows(open).at(-1), ['Links', 'Open in VS Code']);
  assert.match(B.detail(open), /<a href="vscode:\/\/file\/Users\/me\/\.claude\/kickflip\/worktrees\/A%201" title="Open the worktree in VS Code">Open in VS Code /);
  assert.deepEqual(rows({ ...open, hasNotes: false }).at(-1), ['Links', 'Open in VS Code']);
  for (const lane of ['progress', 'review']) assert.match(B.detail({ ...open, lane }), /Open in VS Code/);
  assert.doesNotMatch(B.detail({ ...open, worktree: null }), /vscode:|Open in VS Code/);
  B.state.board.onHost = false;
  assert.doesNotMatch(B.detail(open), /vscode:/);
  assert.match(B.detail(open), /<a aria-disabled="true" title="not on kickflip host" data-tip="not on kickflip host">Open in VS Code<\/a>/);
  assert.deepEqual(rows(open).at(-1), ['Links', 'Open in VS Code']);
  assert.doesNotMatch(B.detail({ ...open, worktree: null }), /Open in VS Code/);
});

// docs/adr/2026-11-03-0526-a-follow-up-is-a-work-card-with-a-parent.md
// docs/adr/2026-11-15-0840-the-open-card-rows-start-at-its-links-and-drop-status-review-and-ci.md
test("the open card's details list shows Parent, Children, Related to, Blocked by and Blocks as rows of chips, Parent's and Children's only opening, leaving out empty rows but those with an add chip and drawing no Status row; the workflow row has no follow-up Build", () => {
  const app = vm.createContext({ Date: PageDate, document: { addEventListener() {} }, CSS: { escape: (s) => s }, matchMedia: () => ({ matches: false }) });
  for (const file of ['ui-icon-text.js', 'ui.js', 'ui-sheet.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-card-links.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), app);
  // The linked cards are on the board, so each label reads the ref its card has now.
  const onBoard = [53, 75, 80, 94, 95, 99].map((n) => ({ key: `w/GH-${n}`, id: `GH-${n}`, ref: `#${n}`, file: 'w' }));
  const B = { $: () => ({ addEventListener() {}, removeEventListener() {} }), atUnmount() {}, keepSheet() {}, on() {}, store: {}, state: { board: { items: onBoard } }, seen: {}, thread: () => '', heldChip: () => null, sendChips() {}, links: (key) => app.BoardUI.linkContext(onBoard, key) };
  takeParts(app, B);
  vm.runInContext(fs.readFileSync(new URL('./public/app-cards.js', import.meta.url), 'utf8'), app);
  const link = (ref) => ({ key: `w/GH-${ref.slice(1)}`, ref });
  const card = { ...workCard, pr: null, prs: [], reviewers: [], key: 'w/GH-93', ref: '#93', lane: 'todo', action: null, storedLane: 'todo', next: null, deps: ['GH-80'], manualSteps: [], holdable: true,
    parent: link('#53'), children: [link('#94'), link('#95')], related: [link('#75')], blockedBy: [link('#80')], blockers: [link('#80')], blocks: [link('#99')] };
  const rows = (it) => [...B.detail(it).matchAll(/<dt[^>]*>(.*?)<\/dt><dd[^>]*>(.*?)<\/dd>/g)].map(([, k, v]) => [text(k), text(v)]);
  assert.deepEqual(rows(card), [['Parent', '#53'], ['Children', '#94 #95'], ['Tags', '+ Add tag'], ['Related to', '#75 × + Add link'], ['Blocked by', '#80 × + Add blocker'], ['Blocks', '#99 × + Add task']]);
  // The builder's risk is a Risk row under the card links, its word in the colour the PR's Slack bar has.
  for (const [risk, tone] of [['low', 'ready'], ['medium', 'notice'], ['high', 'danger']]) {
    assert.deepEqual(rows({ ...card, risk }).slice(-2), [['Blocks', '#99 × + Add task'], ['Risk', risk]]);
    assert.match(B.detail({ ...card, risk }), new RegExp(`<dt>Risk</dt><dd><span class="risk tone-${tone}">${risk}</span></dd>`));
  }
  assert.deepEqual([...B.detail(card).matchAll(/<a class="card-link" href="([^"]*)">([^<]*)<\/a>/g)].map(([, href, ref]) => [href, ref]),
    [['#selectedCard=w%2FGH-53', '#53'], ['#selectedCard=w%2FGH-94', '#94'], ['#selectedCard=w%2FGH-95', '#95'], ['#selectedCard=w%2FGH-75', '#75'], ['#selectedCard=w%2FGH-80', '#80'], ['#selectedCard=w%2FGH-99', '#99']]);
  // Parent and Children are chips with no × and no add chip.
  assert.match(B.detail(card), /<dt>Children<\/dt><dd><span class="add-chip"><a class="card-link" href="#selectedCard=w%2FGH-94">#94<\/a><\/span> <span class="add-chip"><a class="card-link" href="#selectedCard=w%2FGH-95">#95<\/a><\/span><\/dd>/);
  // No row repeats the card's status: a card with nothing to list has only its Tags, Related to, Blocked by and Blocks rows, for
  // their add chips, whatever its lane or agent (docs/adr/2026-11-22-0200-a-card-carries-board-only-tags.md,
  // docs/adr/2026-11-25-0405-the-owner-links-and-unlinks-a-cards-related-to-by-hand.md,
  // docs/adr/2026-12-04-2330-the-owner-adds-and-removes-blockers-by-hand.md).
  const bare = { ...card, parent: null, children: [], related: [], blockedBy: [], blockers: [], blocks: [] };
  for (const extra of [{ lane: 'todo' }, { lane: 'progress', builder: { progress: 'Building · x', words: 'Building · x', phase: 'building', at: null } }, { lane: 'review' }, { lane: 'done' }]) {
    assert.deepEqual(rows({ ...bare, ...extra }), [['Tags', '+ Add tag'], ['Related to', '+ Add link'], ['Blocked by', '+ Add blocker'], ['Blocks', '+ Add task']], JSON.stringify(extra));
  }
  // A blocker stays in Blocked by once it is Done, drawn with its done ring, while the footer drops it.
  const doneBlocker = { ...bare, blockers: [{ ...link('#80'), lane: 'done' }] };
  assert.deepEqual(rows(doneBlocker), [['Tags', '+ Add tag'], ['Related to', '+ Add link'], ['Blocked by', '#80 × + Add blocker'], ['Blocks', '+ Add task']]);
  assert.match(B.detail(doneBlocker), /<dt>Blocked by<\/dt><dd><span class="add-chip"[^>]*><a class="card-link" href="#selectedCard=w%2FGH-80">#80<span class="status link-lane done"><\/span><\/a><button type="button" data-chip-remove="w\/GH-80"/);
  assert.doesNotMatch(app.BoardUI.workLines({ ...doneBlocker, footer: footerOf(doneBlocker), ticket: null }), /blocked by/);
  assert.doesNotMatch(B.detail(card), /data-confirm="build"|Filed from|Waits on/);
  assert.deepEqual(lines(app.BoardUI.workLines({ ...card, footer: footerOf(card), ticket: null })).slice(0, 2), ['#93 Five', 'blocked by #80']);
  assert.doesNotMatch(app.BoardUI.workLines(card), /follow-up/);
});

// docs/adr/2026-11-13-1120-every-task-reference-links-and-shows-its-lane-ring.md
test('every task reference the board draws is a link ending with its lane ring: the footer, the open card rows and the Done list', () => {
  const app = vm.createContext({ document: { addEventListener() {} }, CSS: { escape: (s) => s }, matchMedia: () => ({ matches: false }) });
  for (const file of ['ui-icon-text.js', 'ui.js', 'ui-sheet.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-card-links.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), app);
  const B = { $: () => ({ addEventListener() {}, removeEventListener() {} }), atUnmount() {}, keepSheet() {}, on() {}, store: {}, state: { board: { items: [] } }, seen: {}, thread: () => '', heldChip: () => null, sendChips() {}, links: (key) => app.BoardUI.linkContext([], key) };
  takeParts(app, B);
  vm.runInContext(fs.readFileSync(new URL('./public/app-cards.js', import.meta.url), 'utf8'), app);
  const link = (ref, lane) => ({ key: `w/GH-${ref.slice(1)}`, ref, lane });
  const card = { ...workCard, pr: null, prs: [], reviewers: [], key: 'w/GH-93', ref: '#93', lane: 'todo', action: null, storedLane: 'todo', next: null, deps: ['GH-80'], manualSteps: [], holdable: true,
    parent: link('#53', 'done'), children: [link('#94', 'progress')], related: [link('#75', 'review')], blockedBy: [link('#80', 'progress'), link('#81', 'todo')], blockers: [link('#80', 'progress'), link('#81', 'todo')], blocks: [link('#99', 'todo')] };
  // Each anchor to a card is followed, inside it, by that card's ring.
  const anchors = (html) => [...html.matchAll(/<a\b[^>]*href="#selectedCard=[^"]*"[^>]*>(.*?)<\/a>/g)].map(([, inner]) => inner);
  const bare = (html) => anchors(html).filter((inner) => !/<span class="status link-lane \w+"><\/span>$/.test(inner));
  const detail = B.detail(card);
  const footer = app.BoardUI.workLines({ ...card, footer: footerOf(card) });
  assert.deepEqual(anchors(footer).map(text), ['blocked by #80', '#81']);
  assert.deepEqual(anchors(detail).map(text), ['#53', '#94', '#75', '#80', '#81', '#99']);
  assert.deepEqual(bare(footer), []);
  assert.deepEqual(bare(detail), []);
  assert.match(footer, /blocked by #80<span class="status link-lane progress"><\/span><\/a><span class="sep">, <\/span><a class="card-blocked" href="#selectedCard=w%2FGH-81">#81<span class="status link-lane todo">/);
  assert.match(app.BoardUI.taskLink('w/A1', 'A1', 'done', { cls: 'card-link' }), /^<a class="card-link" href="#selectedCard=w%2FA1">A1<span class="status link-lane done"><\/span><\/a>$/);
});

test('the side pages wait out a board restart: a failed request, a 5xx or a body that is not JSON shows Board restarting… and retries with a growing backoff, until about limit ms', async () => {
  const answers = (list) => { const calls = []; return { calls, fetch: async (url) => { calls.push(url); const a = list.shift(); if (a instanceof Error) throw a; return { ok: a.status < 400, status: a.status, headers: new Headers({ 'x-kickflip-hub': '1' }), text: async () => a.body }; } }; };
  const waits = [];
  const sleep = async (ms) => { waits.push(ms); };
  const restarting = answers([new Error('refused'), { status: 502, body: '<html>Bad gateway</html>' }, { status: 200, body: '<!doctype html>' }, { status: 200, body: '{"ref":"INT-1"}' }]);
  const r = await ui.fetchJSON('api/notes?item=w%2FA1', { fetch: restarting.fetch, sleep, onWait: (ms) => waits.push(`wait ${ms}`) });
  assert.deepEqual(plain(r), { ok: true, status: 200, body: { ref: 'INT-1' } });
  assert.deepEqual(waits, ['wait 0', 500, 'wait 500', 1000, 'wait 1500', 2000]);
  const missing = await ui.fetchJSON('x', { fetch: answers([{ status: 404, body: '{"error":"w/A1 has no notes"}' }]).fetch, sleep });
  assert.deepEqual(plain(missing), { ok: false, status: 404, body: { error: 'w/A1 has no notes' } });
  const down = answers(Array.from({ length: 20 }, () => ({ status: 502, body: 'Bad gateway' })));
  await assert.rejects(ui.fetchJSON('x', { fetch: down.fetch, sleep, limit: 3000 }), /the board answered 502/);
  assert.equal(down.calls.length, 4);
  assert.equal(ui.restartNotice().includes(ui.RESTARTING), true);
});

// docs/adr/2026-11-06-0135-a-board-out-of-reach-keeps-its-copy-or-shows-a-landing.md
test('a failed board request reads as one of six states, each with its landing line and hint, from what the hub marks on its answer', () => {
  const answer = (status, headers = {}) => ({ status, headers: new Headers(headers) });
  const read = (r, online) => { const d = ui.downOf(r, online); return [d.state, d.line, d.hint]; };
  const back = 'This page comes back by itself.';
  assert.deepEqual(read(answer(502, { 'x-kickflip-down': 'code' })), ['restarting', 'Board restarting', `Its code changed. ${back}`]);
  assert.deepEqual(read(answer(502, { 'x-kickflip-down': 'starting' })), ['restarting', 'Board restarting', `It’s starting. ${back}`]);
  assert.deepEqual(read(answer(502, { 'x-kickflip-down': 'crashed' })), ['restarting', 'Board restarting', `It stopped, and the hub is starting it again. ${back}`]);
  assert.deepEqual(read(answer(502, { 'x-kickflip-down': 'stopped' })), ['stopped', 'Board stopped', 'Nothing answers on its port. Its Claude session has to start it.']);
  assert.deepEqual(read(answer(404, { 'x-kickflip-down': 'removed' })), ['removed', 'This board is gone', 'The hub no longer lists it.']);
  assert.deepEqual(read(answer(403, { 'x-kickflip-down': 'access', 'x-kickflip-account': 'Tailscale account' })), ['access', 'You no longer have access', 'Only its owner’s Tailscale account opens it.']);
  assert.equal(ui.downOf(answer(403, { 'x-kickflip-down': 'access', 'x-kickflip-account': 'fake tailnet account' })).hint, 'Only its owner’s fake tailnet account opens it.', 'the hub names the account in its adapter’s words');
  assert.deepEqual(read(answer(200, { 'x-app-shell': '1' })), ['access', 'You no longer have access', 'Only its owner’s tailnet account opens it.'], 'a dropped share redirects the request to the shell at /, which names no account');
  assert.deepEqual(read(answer(500, { 'x-kickflip-hub': '1' })), ['erroring', 'Board restarting', 'It answers with errors. Retrying for 30 seconds.']);
  assert.equal(ui.downOf(answer(200, { 'x-kickflip-hub': '1' })).state, 'erroring', 'a body that is not JSON');
  const offline = ['unreachable', 'Board offline', 'The hub, your connection or the host is down. Retrying.'];
  assert.deepEqual(read(null), offline, 'nothing answered, or the request timed out');
  assert.deepEqual(read(answer(502)), offline, 'an answer the hub never marked: Tailscale, with the hub down');
  assert.deepEqual(read(answer(502, { 'x-kickflip-down': 'code' }), false), offline, 'the device itself is offline');

  const html = ui.downLanding(ui.downOf(answer(502, { 'x-kickflip-down': 'stopped' })));
  assert.match(html, /class="down-landing" data-down="stopped"/);
  assert.match(html, /<img class="down-landing-mark" src="\/_hub\/kickflip\.png\?v=\w+"/);
  assert.deepEqual(text(html), 'Board stopped Nothing answers on its port. Its Claude session has to start it.');
  assert.equal(ui.downOf(answer(502, { 'x-kickflip-down': 'code' })).retries, true);
  assert.deepEqual(['removed', 'access'].map((d) => ui.downOf(answer(404, { 'x-kickflip-down': d })).retries), [false, false], 'nothing brings these back by itself');
  assert.equal(text(ui.copyNote('the notes', ago(0.2))), 'Copy of the notes as of 12 min ago. Read only.');
  assert.equal(text(ui.copyNote('Settings', ago(0.2), 'It is sent later.')), 'Copy of Settings as of 12 min ago. It is sent later.');
});

test('a side page request that keeps failing carries its state, and each wait names the state so far', async () => {
  const waits = [];
  const down = async () => ({ ok: false, status: 502, headers: new Headers({ 'x-kickflip-down': 'stopped' }), text: async () => 'down' });
  await assert.rejects(ui.fetchJSON('x', { fetch: down, sleep: async () => {}, limit: 1000, onWait: (ms, d) => waits.push(d.state) }), (e) => e.down.state === 'stopped');
  assert.deepEqual(waits, ['stopped', 'stopped']);
  await assert.rejects(ui.fetchJSON('x', { fetch: async () => { throw new TypeError('Failed to fetch'); }, sleep: async () => {}, limit: 0 }), (e) => e.down.state === 'unreachable');
});

// docs/adr/2026-11-16-1600-owner-taps-wait-for-the-host-in-the-outbox.md
test("offline, no button is held: the board's copy greys and stops nothing, since every tap waits in the outbox", () => {
  const css = boardCss;
  assert.doesNotMatch(css, /\.offline :is\(/);
  assert.deepEqual([ui.SENDS, ui.holdSends, ui.WAITING], [undefined, undefined, undefined]);
  assert.equal(ui.SEND_LIMIT_MS, 15000);
});

test('sendWithin hands the send a live abort signal and passes its answer through', async () => {
  let signal;
  assert.equal(await ui.sendWithin((s) => { signal = s; return Promise.resolve('ok'); }), 'ok');
  assert.equal(signal.aborted, false);
  await assert.rejects(ui.sendWithin(() => Promise.reject(Object.assign(new Error('409'), { status: 409 }))), { status: 409 });
});

// docs/adr/2026-11-30-2305-a-send-is-not-sent-only-once-the-board-holds-nothing-under-its-send-id.md
test('a send whose connection dropped asks the board whether it holds the send: one it holds resolves as sent, one it does not, or a check that fails, rejects as before', async () => {
  const dropped = () => Promise.reject(Object.assign(new TypeError('Failed to fetch'), { unreachable: true }));
  const asked = [];
  const held = (answer) => (signal) => { asked.push(signal.aborted); return answer; };
  assert.equal(await ui.sendWithin(dropped, held(Promise.resolve(true))), null);
  await assert.rejects(ui.sendWithin(dropped, held(Promise.resolve(false))), { unreachable: true });
  await assert.rejects(ui.sendWithin(dropped, held(Promise.reject(new TypeError('Failed to fetch')))), { unreachable: true });
  assert.deepEqual(asked, [false, false, false], 'each check gets a live signal');
  await assert.rejects(ui.sendWithin(() => Promise.reject(Object.assign(new Error('409'), { status: 409 })), held(Promise.resolve(true))), { status: 409 }, "the board's own refusal is its word, asked nothing");
  assert.equal(asked.length, 3);
  await assert.rejects(ui.sendWithin(dropped), { unreachable: true }, 'with no check it rejects as before');
});

// [A change sent again runs once and never undoes a newer one](../docs/adr/2026-12-26-1400-a-change-sent-again-runs-once-and-never-undoes-a-newer-one.md)
test('a send and its check share one limit of 15 s: at 12 s the board is asked while the send goes on', async (t) => {
  const was = { setTimeout: context.setTimeout, clearTimeout: context.clearTimeout, Date: context.Date };
  t.after(() => Object.assign(context, was));
  let now = 0, timers = [];
  context.Date = { now: () => now };
  const later = (fn, ms) => { const timer = { fn, at: now + ms }; timers.push(timer); return timer; };
  context.setTimeout = later;
  context.clearTimeout = (timer) => { timers = timers.filter((x) => x !== timer); };
  // Runs one send to its end. → how it ended, when, and when the board was asked
  const ends = async (send, held) => {
    now = 0; timers = [];
    let asked = null, ended = null;
    ui.sendWithin(send, held && (() => { asked = now; return held(); })).then((v) => { ended = v; }, (e) => { ended = e.timedOut ? 'timed out' : e; });
    for (;;) {
      await new Promise((r) => setImmediate(r));
      if (ended !== null || !timers.length) return [ended, now, asked];
      const [next] = timers.sort((a, b) => a.at - b.at);
      timers = timers.filter((x) => x !== next);
      now = next.at;
      next.fn();
    }
  };
  const never = () => new Promise(() => {});
  const at = (ms, value) => () => new Promise((resolve) => { later(() => resolve(value), ms); });
  assert.deepEqual(await ends(never, never), ['timed out', 15_000, 12_000]);
  assert.deepEqual(await ends(never, async () => false), ['timed out', 15_000, 12_000], 'one the board does not hold has the rest of the limit');
  assert.deepEqual(await ends(at(14_000, 'ok'), async () => false), ['ok', 14_000, 12_000], 'a late answer still counts');
  assert.deepEqual(await ends(never), ['timed out', 15_000, null]);
});

// docs/adr/2026-12-25-1100-a-stopping-board-takes-no-new-work-and-has-15-seconds-to-finish.md
test('a change a restart turned away goes again once the hub answers, for 45 s at most, and any other failure is not sent twice', async () => {
  const refusal = { ok: false, status: 503, headers: new Headers({ 'x-kickflip-restarting': '1' }) };
  const taken = { ok: true, status: 200, headers: new Headers() };
  // Sends run() against answers in turn, the last one again and again. → what came of it, the sends and the seconds slept
  /** @param {any[]} answers @param {(slept: number) => boolean} [up] */
  const through = async (answers, up = () => true) => {
    let sends = 0, slept = 0;
    const run = async () => { const a = answers[Math.min(sends++, answers.length - 1)]; if (a instanceof Error) throw a; return a; };
    const out = await ui.throughRestart(run, { sleep: async (ms) => { slept += ms / 1000; }, hubUp: async () => up(slept) }).catch((e) => e);
    return { out, sends, slept };
  };
  assert.deepEqual(await through([taken]), { out: taken, sends: 1, slept: 0 });
  assert.deepEqual(await through([refusal, refusal, taken], (slept) => slept >= 5), { out: taken, sends: 3, slept: 6 });
  const turnedAway = Object.assign(new Error('503'), { restarting: true });
  assert.deepEqual(await through([turnedAway, taken]), { out: taken, sends: 2, slept: 1 });
  assert.deepEqual(await through([refusal], () => false), { out: refusal, sends: 1, slept: 45 });
  const dropped = new TypeError('Failed to fetch');
  assert.deepEqual(await through([dropped, taken]), { out: dropped, sends: 1, slept: 0 }, 'it may have been done');
});

test('heldAt asks a sent check url, reading only recorded: true as held', async () => {
  const fetches = [];
  const fetch = (body, ok = true) => async (url, opts) => { fetches.push([url, opts.cache]); return { ok, json: async () => body }; };
  context.fetch = fetch({ recorded: true });
  assert.equal(await ui.heldAt('https://mac.ts.net/a/api/sent?id=x')(new AbortController().signal), true);
  context.fetch = fetch({ recorded: false });
  assert.equal(await ui.heldAt('u')(new AbortController().signal), false);
  context.fetch = fetch({ recorded: true }, false);
  assert.equal(await ui.heldAt('u')(new AbortController().signal), false);
  delete context.fetch;
  assert.deepEqual(fetches[0], ['https://mac.ts.net/a/api/sent?id=x', 'no-store']);
});

// docs/adr/2026-11-04-0128-the-board-download-leaves-out-resolved-questions.md
test('a side page names the board it holds by its version, and an unchanged board answers 304 with no body', async () => {
  const asked = [];
  const fetch = async (url, opts) => { asked.push(opts.headers || {}); return opts.headers?.['if-none-match'] === '"v1"' ? { ok: false, status: 304, text: async () => '' } : { ok: true, status: 200, text: async () => '{"version":"v2"}' }; };
  assert.deepEqual(plain(await ui.fetchJSON('api/board', { fetch, tag: 'v1' })), { ok: true, status: 304, body: null });
  assert.deepEqual(plain(await ui.fetchJSON('api/board', { fetch, tag: 'v0' })), { ok: true, status: 200, body: { version: 'v2' } });
  await ui.fetchJSON('api/board', { fetch });
  assert.deepEqual(plain(asked), [{ 'if-none-match': '"v1"' }, { 'if-none-match': '"v0"' }, {}]);
});

// docs/adr/2026-11-18-2100-a-card-tap-logs-a-sending-line-and-its-button-just-disables.md: its thread line carries the
// tap's sending…, so a sending card button is only disabled (ui.js SENDING), dimmed as any disabled button, with no spinner.
test('a sending card button, Done, the owner check and Merge, is disabled with no spinner', () => {
  const it = { key: 'w/A1', sending: ['finish', 'merge'], merging: true, action: { kind: 'close', url: '#selectedCard=w%2FA1&reply', label: 'Deploy it', step: 'Deploy it' }, release: null };
  assert.equal(ui.SENDING, ' disabled');
  for (const html of [ui.doneButton(it), ui.mergeButton(it)]) {
    assert.match(html, / disabled/);
    assert.doesNotMatch(html, /aria-busy|try-spin|it-spinner/);
  }
});

test("an open card waiting on the owner's Merge shows a Merge button that confirms first, and stays disabled, with no spinner, while the session merges it", () => {
  const merge = (it) => { const html = ui.mergeButton(it); return html && [text(html), / disabled/.test(html) && !/aria-busy/.test(html), /data-confirm="merge"/.test(html), /data-key="w\/A1"/.test(html)]; };
  const waiting = { key: 'w/A1', action: { kind: 'merge', url: '#selectedCard=w%2FA1', label: 'Merge' }, merging: false };
  assert.deepEqual(merge(waiting), ['Merge', false, true, true]);
  assert.deepEqual(merge({ key: 'w/A1', action: null, merging: true }), ['Merge', true, true, true]);
  const steps = { kind: 'steps', url: '#selectedCard=w%2FA1', label: 'Run the manual steps, then merge' };
  assert.equal(merge({ key: 'w/A1', action: steps, merging: false }), '');
  assert.deepEqual(merge({ key: 'w/A1', action: { ...steps, merge: true }, merging: false }), ['Merge', false, true, true]);
  assert.equal(merge({ key: 'w/A1', action: null, merging: false }), '');
  assert.equal(merge(undefined), '');
});

// docs/adr/2026-12-10-1210-a-refused-merge-tap-offers-merge-anyway-for-the-owners-judgment.md
test("a card whose Merge was refused for the owner's judgment alone shows Merge anyway, its tooltip naming the reasons", () => {
  const html = ui.mergeButton({ key: 'w/A1', action: { kind: 'merge', url: '#selectedCard=w%2FA1', label: 'Merge' }, merging: false, mergeAnyway: 'commits after the approval; manual steps' });
  assert.equal(text(html), 'Merge anyway');
  assert.match(html, /data-confirm="merge"/);
  assert.match(html, /title="Not merged: commits after the approval; manual steps"/);
});

// docs/adr/2026-11-06-0102-a-block-past-todo-bumps-a-build-and-holds-a-land.md
test('a blocked card shows its Merge disabled, its tooltip naming what blocks it', () => {
  const html = ui.mergeButton({ key: 'w/A1', action: null, merging: false, mergeWait: 'Blocked by #53' });
  assert.equal(text(html), 'Merge');
  assert.match(html, / aria-disabled="true"/);
  assert.match(html, /title="Blocked by #53"/);
  assert.doesNotMatch(html, /data-confirm/);
});

// docs/adr/2026-12-26-0530-one-button-says-ready-on-a-draft-and-merge-after.md
test("a task's open PRs have one button: a blue Ready while any is a draft, else an orange Merge, which says why while it can't merge", () => {
  const button = (it) => {
    const html = ui.mergeButton({ key: 'w/A1', lane: 'review', action: null, ...it });
    return html && [text(html), /class="(\w+)/.exec(html)[1], /data-confirm="(\w+)"/.exec(html)?.[1] ?? null, / disabled/.test(html), /data-tip="([^"]*)"/.exec(html)?.[1] ?? null];
  };
  const draft = { status: 'draft' }, open = { status: 'open' }, merged = { status: 'merged' };
  const wait = 'Waiting for a review and 2 checks';
  assert.deepEqual(button({ prs: [draft], action: { kind: 'ready' } }), ['Ready', 'primary', 'ready', false, null]);
  assert.deepEqual(button({ prs: [open, draft] }), ['Ready', 'primary', 'ready', false, null]);
  assert.deepEqual(button({ prs: [draft], readying: true }), ['Ready', 'primary', 'ready', true, null]);
  assert.deepEqual(button({ prs: [draft], sending: ['ready'] }), ['Ready', 'primary', 'ready', true, null]);
  assert.deepEqual(button({ prs: [draft], mergeWait: 'Blocked by the owner' }), ['Ready', 'primary', null, false, 'Blocked by the owner']);
  assert.deepEqual(button({ prs: [open], mergeWait: wait }), ['Merge', 'resolves', null, false, wait]);
  assert.deepEqual(button({ prs: [open] }), ['Merge', 'resolves', 'merge', false, null]);
  assert.deepEqual(button({ prs: [open], merging: true }), ['Merge', 'resolves', 'merge', true, null]);
  for (const it of [{ prs: [] }, { prs: [merged] }, { prs: [open], lane: 'done' }]) assert.equal(button(it), '');
});

test("the Merge button keeps its colour from idle through the tap and the merge", () => {
  const cls = (it) => /class="([^"]*)"/.exec(ui.mergeButton(it))[1];
  const idle = { key: 'w/A1', action: { kind: 'merge', url: '#selectedCard=w%2FA1', label: 'Merge' }, merging: false };
  assert.equal(cls(idle), 'resolves ready-merge');
  assert.equal(cls({ key: 'w/A1', action: null, merging: true }), 'resolves ready-merge');
});

// docs/adr/2026-11-05-0300-implement-in-the-thread-queues-the-card-for-the-orchestrator.md
test("an open card's action row has no Start, which lives in a Todo card's thread box, nor Grill or Prototype; a card the owner blocked shows Unblock", () => {
  const app = vm.createContext({ Date: PageDate, document: { addEventListener() {} }, CSS: { escape: (s) => s }, matchMedia: () => ({ matches: false }) });
  for (const file of ['ui-icon-text.js', 'ui.js', 'ui-sheet.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-card-links.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), app);
  const B = { $: () => ({ addEventListener() {}, removeEventListener() {} }), atUnmount() {}, keepSheet() {}, on() {}, store: {}, state: { board: { items: [] } }, seen: {}, thread: () => '', heldChip: () => null, sendChips() {}, links: (key) => app.BoardUI.linkContext([], key) };
  takeParts(app, B);
  vm.runInContext(fs.readFileSync(new URL('./public/app-cards.js', import.meta.url), 'utf8'), app);
  const todo = { ...workCard, pr: null, prs: [], reviewers: [], key: 'w/A1', lane: 'todo', action: null, deps: [], manualSteps: [], holdable: true, hasNotes: true,
    try: { kind: 'web', script: true, changes: false }, buildable: true };
  const row = (it) => [...B.detail(it).match(/<div class="action-row workflow">(.*?)<\/div>/)[1].matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(([, label]) => label);
  assert.deepEqual(row(todo), ['Block', 'Questions']);
  const changed = { ...todo, try: { ...todo.try, changes: true } };
  assert.deepEqual(row(changed), ['Block', 'Build', 'Questions']);
  assert.deepEqual(row({ ...changed, ready: true }), ['Block', 'Build', 'Questions']);
  assert.deepEqual(row({ ...changed, lane: 'progress' }), ['Block', 'Build']);
  const blocked = { ...todo, ownerBlock: { until: null }, blocked: true };
  assert.deepEqual(row(blocked), ['Unblock', 'Questions']);
  assert.deepEqual(row({ ...blocked, buildable: false }), ['Unblock', 'Questions']);
});

// docs/adr/2026-12-25-1241-a-tasks-questions-button-says-questions-and-is-blue.md
test("the blue button's label reads on it in the light and the dark theme", () => {
  const sheet = (name) => fs.readFileSync(new URL(name, import.meta.url), 'utf8');
  assert.match(sheet('./public/base.css'), /:is\(a, button\)\.asks \{ border-color: var\(--color-info\); background: var\(--color-info\); color: var\(--on-accent\); \}/);
  const colors = sheet('../shared/colors.css');
  assert.match(colors, /--color-info: var\(--accent\)/);
  const luminance = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const all = (name) => [...colors.matchAll(new RegExp(`${name}: (#[0-9a-f]{6})`, 'g'))].map((m) => m[1]);
  const [fills, labels] = [all('--accent'), all('--on-accent')];
  assert.deepEqual([fills.length, labels.length], [2, 2], 'light and dark');
  fills.forEach((fill, theme) => {
    const [low, high] = [luminance(fill), luminance(labels[theme])].sort((a, b) => a - b);
    assert.ok((high + 0.05) / (low + 0.05) >= 4.5, `${labels[theme]} on ${fill}`);
  });
});

test('the working line reads thinking, in one shared class on the card and in the thread', () => {
  const ask = { kind: 'ask', key: 'ask:a1', id: 'a1', ref: '10:00', title: 'Fix it', pr: null, prs: [], deps: [], blockedBy: [], working: true, workingSince: ago(1), ask: { askedAt: ago(1) } };
  assert.match(workLines(ask), /<div class="line3 sub agent"><span class="thinking" data-since/);
  assert.match(ui.threadMessages([{ ts: ago(3), who: 'love', via: 'site', kind: 'item-message', text: 'Fix it', eventId: 'e1', reply: null, state: 'working' }]), /<div class="reply muted small msg-foot"><span>[^<]+<\/span><span>·<\/span><span class="thinking">/);
});

// docs/adr/2026-12-17-1910-every-live-status-ends-with-its-duration.md
test('thinking… counts up from when the message was marked: now under a minute, then minutes, then hours and minutes', () => {
  const marked = (min) => new Date(NOW - min * 60000).toISOString();
  const foot = (since) => text(ui.threadMessages([{ ts: ago(3), who: 'love', via: 'site', kind: 'item-message', text: 'Fix it', eventId: 'e1', reply: null, state: 'working', since }]).match(/<span class="thinking"[^>]*>.*?thinking…[^<]*<\/span>/s)[0]);
  assert.equal(foot(marked(0.5)), 'thinking…');
  assert.equal(foot(marked(3)), 'thinking… (3m)');
  assert.equal(foot(marked(65)), 'thinking… (1h 5m)');
  assert.equal(foot(marked(120)), 'thinking… (2h)');
  assert.deepEqual([0, 59, 60].map((s) => ui.liveFor(marked(s / 60), NOW)), ['', '', '(1m)']);
  assert.equal(ui.liveFor(marked(-0.5), NOW), '', "a host clock ahead of this device's");
  assert.equal(ui.liveFor(null, NOW), '', 'a status with no start');
  assert.equal(ui.liveFor(marked(26 * 60), NOW), '(1d 2h)');
  assert.equal(ui.liveFor(marked(48 * 60), NOW), '(2d)');
  assert.match(ui.threadMessages([{ ts: ago(3), who: 'love', via: 'site', kind: 'item-message', text: 'x', eventId: 'e1', reply: null, state: 'working', since: marked(3) }]), new RegExp(`<span class="thinking" data-since="${ui.esc(marked(3))}" data-word="thinking…">`));});

test('the New strip counts thinking… up the same way', () => {
  const since = new Date(NOW - 4 * 60000).toISOString();
  const ask = (extra) => ({ kind: 'work', id: 'T-3', key: 'w/T-3', ref: 'T-3', isNew: true, created: ago(1), ask: { eventId: 'a1', askedAt: ago(1), canEdit: true, text: 'Fix', files: [], state: 'working', ...extra } });
  const strip = (extra) => ui.newStrip(ui.newEntries({ items: [ask(extra)], merges: [] }, {}));
  assert.match(strip({ since }), /<span class="new-thinking" data-since="[^"]+" data-word="thinking…"><span class="it it-current"><span class="it-i it-pulse" aria-hidden="true"><\/span><\/span>thinking… \(4m\)<\/span>/);
  assert.match(strip({}), /<span class="new-thinking"><span class="it it-current"><span class="it-i it-pulse" aria-hidden="true"><\/span><\/span>thinking…<\/span>/);
});

// docs/adr/2026-11-15-0040-a-new-tasks-media-shows-as-thumbnails-and-sends-atomically.md
test("a New task's files show as the thread's thumbnails and file chips on its strip row while waiting, and still on its Ticket created and Added to rows", () => {
  const shot = { name: 'shot.png', url: 'uploads/1-shot.png', type: 'image/png' };
  const log = { name: 'run.log', url: 'uploads/2-run.log', type: 'text/plain' };
  const sent = ago(1);
  const waiting = { kind: 'work', id: 'T-3', key: 'w/T-3', ref: 'T-3', isNew: true, created: sent, ask: { eventId: 'a1', askedAt: sent, canEdit: true, text: 'Fix', files: [shot, log], state: 'waiting' } };
  const made = { kind: 'work', id: 'T-4', key: 'w/T-4', ref: 'T-4', fromAsk: 'a2', created: sent, ingested: { at: ago(0.5), text: 'Made', files: [shot] } };
  const merge = { key: 'w/T-2', ref: 'T-2', at: ago(0.2), id: 'a3', askedAt: ago(0.8), message: 'Also', files: [log] };
  const entries = ui.newEntries({ items: [waiting, made], merges: [merge] }, {});
  const filesOf = (id) => {
    const html = ui.newStrip(entries.filter((e) => e.id === id));
    return [...html.matchAll(/<(a|span) class="(file-thumb|file-link)"/g)].map((m) => m[2]);
  };
  assert.deepEqual([filesOf('a1'), filesOf('a2'), filesOf('a3')], [['file-thumb', 'file-link'], ['file-thumb'], ['file-link']]);
  // The thread's own renderer, so the row and the task's first thread message draw them alike.
  assert.ok(ui.newStrip(entries.filter((e) => e.id === 'a2')).includes(ui.attachments([shot])));
  assert.ok(ui.threadMessages([{ ts: sent, who: 'love', via: 'ask', kind: 'ask', text: 'Fix', files: [shot, log], eventId: 'a1', state: 'waiting' }]).includes(ui.attachments([shot, log])));
});

test("an unsent New task's files still uploading show as dimmed thumbnails or chips with a progress bar; one whose try failed reads retrying… until it is up, one that can never go says why, each with an X, and none has a retry of its own", () => {
  const list = [
    { id: 'f1', name: 'up.png', type: 'image/png', preview: 'blob:up', status: 'done', file: { name: 'up.png', url: 'uploads/1-up.png', type: 'image/png' } },
    { id: 'f2', name: 'busy.png', type: 'image/png', preview: 'blob:busy', status: 'uploading', progress: 0.42 },
    { id: 'f3', name: 'bad.png', type: 'image/png', preview: 'blob:bad', status: 'error', tries: 1 },
    { id: 'f4', name: 'big.log', type: 'text/plain', status: 'error', error: 'Over 20 MB', final: true },
    { id: 'f5', name: 'again.png', type: 'image/png', preview: 'blob:again', status: 'uploading', progress: 0.1, tries: 1 },
  ];
  const html = ui.uploadTiles(list);
  const tiles = [...html.matchAll(/<span class="(file-thumb|file-link) ([\w ]+)"/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(tiles, [['file-thumb', 'done'], ['file-thumb', 'uploading'], ['file-thumb', 'error retry'], ['file-link', 'error'], ['file-thumb', 'uploading retry']]);
  assert.match(html, /<img src="blob:busy" alt="busy\.png">/);
  assert.match(html, /role="progressbar" aria-label="Uploading busy\.png" aria-valuenow="42"/);
  assert.deepEqual([...html.matchAll(/data-unattach="(\w+)" aria-label="([^"]+)"/g)].map((m) => [m[1], m[2]]), [['f3', 'Remove bad.png'], ['f4', 'Remove big.log'], ['f5', 'Remove again.png']]);
  assert.deepEqual([...html.matchAll(/<span class="perr">([^<]+)<\/span>/g)].map((m) => m[1]), ['retrying…', 'Over 20 MB', 'retrying…']);
  assert.doesNotMatch(html, /data-retry/);
  // The row draws them inside its uploads box, which attach.js's X reads, with the footer's sending… or retrying….
  const row = ui.newStrip([{ id: 's1', sent: ago(1), text: 'Look', files: [], uploads: { box: 'send:s1', list }, unsent: { sendId: 's1', state: 'retrying' } }]);
  assert.ok(row.includes(`<div data-uploads="send:s1">${html}</div>`));
  assert.match(row, /retrying…/);
});

// docs/adr/2026-11-18-2330-deleting-a-new-ask-reads-deleting-on-its-own-row.md
test("a New ask being deleted drops its trash and reads <time> · deleting…, in red with an X once a try failed, or why it is refused; an unsent task that hasn't failed has a trash of its own", () => {
  const sent = ago(1);
  const card = { kind: 'work', id: 'T-3', key: 'w/T-3', ref: 'T-3', isNew: true, created: sent, ask: { eventId: 'a1', askedAt: sent, canEdit: true, text: 'Fix', files: [], state: 'waiting' } };
  const [entry] = ui.newEntries({ items: [card], merges: [] }, {});
  const row = (e) => ui.newStrip([e]);
  const foot = (html) => /<div class="new-line sub">(.*?)<\/div>/s.exec(html)[1].replace(/<[^>]+>/g, '');
  const at = ui.time(sent);
  assert.match(row(entry), /data-withdraw="a1"/);
  /** @type {[send: object, words: string, tries: boolean, dismiss: boolean][]} */
  const states = [[{ state: 'sending' }, 'deleting…', false, false], [{ state: 'retrying' }, 'deleting…', true, true], [{ state: 'refused', why: 'It started' }, 'refused: It started', false, true], [{ state: 'sending', back: true }, 'undoing…', false, false]];
  for (const [send, words, tries, dismiss] of states) {
    const html = row({ ...entry, deleting: { sendId: 'd1', ...send } });
    assert.doesNotMatch(html, /data-withdraw/, words);
    assert.equal(foot(html), `${at} · ${words}`);
    assert.deepEqual([/data-try="d1"/.test(html), /data-unsend="d1"/.test(html)], [tries, dismiss], words);
  }
  // The New task box's send, before the board has it: its trash while it sends (app-threads.js unsentAsks gives it none once a try failed, as its X takes it back).
  const unsent = (state, extra) => row({ id: 's1', sent, text: 'Look', files: [], unsent: { sendId: 's1', state }, withdraw: true, ...extra });
  assert.match(unsent('sending'), /data-withdraw="s1"/);
  assert.doesNotMatch(row({ id: 's1', sent, text: 'Look', files: [], unsent: { sendId: 's1', state: 'sending' } }), /data-withdraw/, 'a hub row has none');
  const deleting = unsent('sending', { deleting: { sendId: 'd2', state: 'sending' } });
  assert.deepEqual([/data-withdraw/.test(deleting), foot(deleting)], [false, `${at} · deleting…`]);
});

// docs/adr/2026-11-12-2030-a-thread-message-shows-at-once-and-the-browser-keeps-it-until-sent.md
test("an owner's message reads its time first in the footer, then sending… or waiting… in grey or thinking… with the working dot; a failed send reads retrying… in red with an X, one taken back deleting…, and one refused why; no message has Edit or Delete", () => {
  const sent = ago(3);
  const at = ui.esc(ui.time(sent));
  const foot = (html) => /<div class="reply muted small msg-foot">(.*?)<\/div>/s.exec(html)?.[1];
  const dot = '<span>·</span>';
  const mine = (extra) => ({ ts: sent, who: 'love', via: 'site', kind: 'item-message', text: 'Fix it', eventId: 'e1', reply: null, state: 'waiting', ...extra });
  const queued = (extra) => ({ ts: sent, who: 'love', kind: 'item-message', text: 'Fix it', files: [], sendId: 's1', state: 'sending', ...extra });
  assert.equal(foot(ui.threadMessages([queued()])), `<span>${at}</span>${dot}${ui.grayPulse('sending…')}`);
  assert.equal(foot(ui.threadMessages([mine()])), `<span>${at}</span>${dot}${waitingSince(sent)}`);
  assert.equal(foot(ui.threadMessages([mine({ state: 'working', since: ago(1) })])), `<span>${at}</span>${dot}${ui.counted('thinking', 'thinking…', ago(1))}`);
  // A message the orchestrator answered keeps its time in the footer, alone.
  assert.equal(foot(ui.threadMessages([mine({ state: 'answered' })])), `<span>${at}</span>`);
  // The time moved to the footer, so the owner's name stands alone.
  assert.match(ui.threadMessages([mine()]), /<div class="who">You<\/div>/);
  const failed = ui.threadMessages([queued({ state: 'retrying' })]);
  assert.ok(foot(failed).startsWith(`<span>${at}</span>${dot}<button type="button" class="not-sent" data-try="s1" aria-label="Not sent, retrying. Tap to try now"`));
  const buttons = (html) => [...html.matchAll(/data-(try|unsend)="(\w+)" aria-label="([^"]+)"/g)].map((m) => [m[1], m[3]]);
  const said = (extra) => foot(ui.threadMessages([queued(extra)])).replace(/<[^>]+>/g, '');
  assert.deepEqual([said({ state: 'retrying' }), buttons(failed)], [`${at}·retrying…`, [['try', 'Not sent, retrying. Tap to try now'], ['unsend', 'Dismiss']]]);
  assert.deepEqual(['sending', 'retrying'].map((state) => said({ state, back: true })), [`${at}·deleting…`, `${at}·deleting…`]);
  assert.doesNotMatch(ui.threadMessages([queued({ state: 'retrying', back: true })]), /data-unsend/, 'its X is spent');
  const refused = queued({ state: 'refused', why: 'It <moved> on' });
  assert.ok(foot(ui.threadMessages([refused])).includes('<span class="not-sent">refused: It &lt;moved&gt; on</span>'));
  assert.deepEqual(buttons(ui.threadMessages([refused])), [['unsend', 'Dismiss']]);
  assert.match(failed, /<div class="msg love" data-send="s1">/);
  assert.doesNotMatch(ui.threadMessages([queued()]), /data-try|data-unsend|data-event/);
  // Nothing in a thread edits or deletes a message, waiting or working.
  const pending = ui.threadMessages([mine(), mine({ eventId: 'e2', state: 'working' }), mine({ eventId: 'a1', kind: 'ask', canEdit: true, canDelete: true })]);
  assert.doesNotMatch(pending, /data-edit|data-withdraw|ask-actions/);
});

// docs/adr/2026-11-14-0530-every-reply-box-tap-shows-its-line-at-once-and-retries-in-place.md
test("a bare tap's line reads its words and time, its icon pulsing while it sends, in red once a try failed, with an X; then waiting… or thinking… after a dot, plain once picked up and for a line no session acts on", () => {
  const sent = ago(3);
  const at = ui.time(sent);
  const words = (html) => html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  const queued = (extra) => ({ ts: sent, who: 'love', kind: 'command', request: true, mark: 'Prototype requested', text: 'Prototype requested', sendId: 's1', state: 'sending', ...extra });
  const board = (extra) => ({ ts: sent, who: 'love', via: 'site', kind: 'prototype-request', text: 'Prototype requested', request: true, command: 'prototype', eventId: 'e1', reply: null, state: 'waiting', ...extra });
  assert.equal(words(ui.threadMessages([queued()])), `Prototype requested · ${at}`);
  assert.match(ui.threadMessages([queued()]), /<div class="msg status-line request" data-send="s1">/);
  // The line keeps its own mark while its tap sends, pulsing, with no dot or spinner beside it.
  assert.doesNotMatch(ui.threadMessages([queued()]), /it-pulse/);
  const mark = `<span class="mark" aria-hidden="true">${ui.MARK_ICONS['Prototype requested']}</span>`;
  assert.ok(ui.threadMessages([queued()]).includes(`<span class="saving" role="img" aria-label="Sending">${mark}</span>`));
  for (const state of ['sending', 'retrying', 'refused', 'waiting', 'answered']) assert.doesNotMatch(ui.threadMessages([queued({ state })]), /it-spinner/);
  assert.equal(words(ui.threadMessages([board()])), `Prototype requested · ${at} · waiting… (3h)`);
  assert.ok(ui.threadMessages([board({ state: 'working', since: ago(1) })]).includes(`· ${ui.esc(at)} · ${ui.counted('thinking', 'thinking…', ago(1))}`));
  assert.equal(words(ui.threadMessages([board({ state: 'answered' })])), `Prototype requested · ${at}`);
  // A Block, Unblock, Done, Reopen or bare Start's line is the board's own, which no session picks up.
  assert.equal(words(ui.threadMessages([{ ts: sent, who: 'love', kind: 'command', command: 'hold', request: true, mark: 'Blocked', text: 'Blocked until 3:00 PM' }])), `Blocked until 3:00 PM · ${at}`);
  const failed = ui.threadMessages([queued({ state: 'retrying' })]);
  assert.equal(words(failed), `Prototype requested · ${at}`);
  assert.match(failed, /<button type="button" class="saving retrying" data-try="s1" aria-label="Not sent, retrying\. Tap to try now"[^>]*><span class="mark"/);
  assert.match(failed, /data-unsend="s1" aria-label="Dismiss"/);
  assert.equal(words(ui.threadMessages([queued({ state: 'retrying', back: true })])), `Prototype requested · ${at} · undoing…`);
  assert.equal(words(ui.threadMessages([queued({ state: 'refused', why: 'It moved on.' })])), `Prototype requested · ${at} · refused: It moved on.`);
});

// docs/adr/2026-11-06-1252-stale-is-automatic-stalled-is-the-orchestrators-flag.md
test('a stale builder has no badge and no nudge: its status line and bars keep their colour, and only the footer reads stale', () => {
  const builder = { progress: 'Running tests', words: 'Running tests', phase: 'building', at: ago(1), stale: true };
  const html = workLines({ ...workCard, lane: 'progress', stale: true, builder });
  assert.match(html, /<div class="line3 sub agent in-progress"><span data-since="[^"]+" data-word="Running tests"><span class="it it-current"><span class="it-i it-pulse" aria-hidden="true"><\/span><\/span>Running tests \(1h\)<\/span><\/div>/);
  assert.doesNotMatch(html, /<button[^>]*line3|data-confirm="nudge"|Stalled|tone-danger|phase-bars dim/);
  assert.match(html, /<span class="card-stale">stale<\/span>/);
  // docs/adr/2026-11-05-0410-a-card-status-word-comes-from-a-signal-the-board-checks.md: a builder whose process is gone
  // reads stopped at once, in its lane colour.
  assert.match(workLines({ ...workCard, lane: 'progress', builder: { ...builder, alive: false, words: 'stopped · Running tests' } }), /<div class="line3 sub agent in-progress"><span data-since="[^"]+" data-word="[^"]+"><span class="it it-current"><span class="it-i it-pulse" aria-hidden="true"><\/span><\/span>stopped · Running tests \(1h\)<\/span><\/div>/);
  for (const next of [{ ...builder, stale: false }, null]) assert.doesNotMatch(workLines({ ...workCard, builder: next }), /stale/);
  assert.doesNotMatch(workLines({ ...workCard, lane: 'done', builder }), /class="[^"]*\bstale\b/);
  const css = boardCss;
  assert.doesNotMatch(css, /\.sub\.agent\.(stale|quiet)/);
  assert.match(css, /^\.card-stale \{ color: var\(--muted\); \}$/m);
  assert.match(css, /^\.card-stalled \{ color: var\(--color-danger\); \}$/m);
  assert.doesNotMatch(css, /nudg|button\.sub/);
});

// docs/adr/2026-12-04-1930-a-busy-host-hold-draws-as-the-cards-live-status-line.md
test("a card whose build a busy host holds reads it as its live status line, in orange with the live lines' age, and its phase word stays", () => {
  const busyHold = { words: "Held: this Mac is busy (memory). Starts when it's normal.", since: ago(14 / 60) };
  const ready = workLines({ ...workCard, lane: 'todo', phase: 'ready', builder: null, next: 'Land it', busyHold });
  assert.match(ready, /<div class="line3 sub agent"><span class="busy-hold" data-since="[^"]+" data-word="Held: this Mac is busy \(memory\)\. Starts when it&#39;s normal\.">Held: this Mac is busy \(memory\)\. Starts when it&#39;s normal\. \(14m\)<\/span><\/div>/);
  assert.match(ready, /card-phase[^>]*>ready</);
  assert.doesNotMatch(ready, /Next: /);
  // It takes the builder's line and its dot, which nothing runs behind yet.
  const progress = workLines({ ...workCard, lane: 'progress', builder: { progress: null, words: 'starting', at: ago(1), held: true }, busyHold });
  assert.match(progress, /class="busy-hold"/);
  assert.doesNotMatch(progress, /starting|it-pulse/);
  // Once the build launches the card carries no hold, and its builder's line is back.
  assert.doesNotMatch(workLines({ ...workCard, lane: 'progress', builder: { progress: null, words: 'starting', at: ago(0) } }), /Held:|busy-hold/);
});

// docs/adr/2026-11-23-1600-a-thread-message-that-failed-to-send-flags-its-card-in-red.md
test("a card says where the owner's messages and answers on it are in its alert row, beside stalled: red retrying… or refused first, then sending…, waiting… and a blue thinking…, the last two left out when its status line says them", () => {
  const alert = (it) => /<div class="line6 sub card-alert">(.*?)<\/div>/.exec(workLines({ ...workCard, laneSince: '2020-01-01T10:00:00.000Z', ...it }))?.[1];
  const said = (it) => alert(it)?.replace(/<[^>]+>/g, '');
  assert.match(alert({ outgoing: { state: 'retrying' } }), /^<span class="card-not-sent" data-not-sent title="A message of yours didn’t send\. Tap to see it\."><span class="[^"]*it-red[^"]*">.*<\/span>retrying…<\/span>$/);
  assert.equal(alert({}), undefined);
  assert.deepEqual([{ state: 'refused' }, { state: 'sending' }, { state: 'sending', back: true }, { state: 'waiting', since: ago(1) }, { state: 'working', since: ago(1) }].map((outgoing) => said({ outgoing })),
    ['refused', 'sending…', 'deleting…', 'waiting… (1h)', 'thinking… (1h)']);
  assert.match(alert({ outgoing: { state: 'retrying' }, stalled: 'x' }), /retrying…<\/span><span class="sep"> · <\/span><span class="card-stalled">stalled<\/span>$/);
  assert.match(boardCss, /^\.card-alert \.card-not-sent \{ color: var\(--color-danger\); \}$/m);
  assert.match(boardCss, /^\.card-alert \.card-thinking \{ color: var\(--color-info\); \}$/m);
});

test("where a card's messages and answers are is the one that most needs the owner's eye, a tap with no words counting as neither", () => {
  const items = ['A1', 'B1', 'C1', 'D1', 'E1'].map((id) => ({ key: `w/${id}` }));
  const words = (key, extra = {}) => ({ sendId: key, key, text: 'Hi', files: [], ...extra });
  const line = (state, extra = {}) => ({ who: 'love', state, ts: clock(1), ...extra });
  const where = (sent) => plain(ui.outgoing(items, { outbox: [], sets: [], threads: new Map(), ...sent }).map((i) => i.outgoing?.state ?? null));
  assert.deepEqual(where({
    outbox: [words('w/A1'), words('w/A1', { tries: 1 }), words('w/A1', { refused: 'No' }), words('w/B1'), { sendId: 't', key: 'w/C1', kind: 'card-tag', files: [], fields: {}, tries: 2 }, words('w/D1', { heldUntil: 1 })],
    sets: [{ sendId: 'q', key: 'w/D1', answers: [{ id: 'q1' }] }],
    threads: new Map([['w/B1', [line('waiting')]], ['w/C1', [line('waiting', { request: true })]], ['w/E1', [line('working', { since: clock(2) }), line('answered')]]]),
  }), ['refused', 'sending', null, 'sending', 'working']);
  assert.equal(ui.outgoing(items, { outbox: [], sets: [], threads: new Map() }), items);
});

// [A failed send retries by itself, and an X takes it back](../docs/adr/2026-12-26-1045-a-failed-send-retries-by-itself-and-an-x-takes-it-back.md)
test('a retry waits 1, 2, 3, 4 and then 5 s on screen, doubling to 60 s off it, and only a 4xx with a reason that is about the send ends it', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 50].map((n) => ui.retryGap(n, true)), [1000, 2000, 3000, 4000, 5000, 5000, 5000]);
  assert.deepEqual([1, 2, 3, 6, 7, 50].map((n) => ui.retryGap(n, false)), [1000, 2000, 4000, 32000, 60000, 60000]);
  const why = (status, reason = 'Because') => ui.refusedWhy({ status, reason });
  assert.deepEqual([400, 404, 409].map((status) => why(status)), ['Because', 'Because', 'Because']);
  assert.deepEqual([401, 403, 408, 421, 429, 500, 503].map((status) => why(status)), Array(7).fill(null), 'signed out, slow or out of reach');
  assert.deepEqual([why(400, ''), ui.refusedWhy(null), ui.refusedWhy(new TypeError('Failed to fetch'))], [null, null, null]);
});

test('a card the orchestrator stalled reads red stalled rightmost on the row under its footer, after its Action needed, in place of stale', () => {
  const action = { kind: 'stalled', url: '#selectedCard=w%2FB5', label: 'stalled: Crashed twice' };
  const html = workLines({ ...workCard, lane: 'progress', laneSince: ago(5), stale: true, stalled: 'Crashed twice', action });
  assert.match(html, /<div class="line6 sub card-alert"><a class="card-action" href="#selectedCard=w%2FB5" title="stalled: Crashed twice"[^>]*>Action needed<\/a><span class="sep"> · <\/span><span class="card-stalled">stalled<\/span><\/div>$/);
  assert.doesNotMatch(html, /card-stale"/);
  const review = workLines({ ...workCard, lane: 'review', laneSince: ago(60 * 24 * 8), stale: true });
  assert.match(review, /<\/time><span class="sep"> · <\/span><span class="card-stale">stale<\/span>/);
});

// docs/adr/2026-11-05-1809-the-orchestrator-stops-the-boards-own-runs.md
test("a run the orchestrator stopped reads the stop's words as its status, plain, with no dot, and a stopped Merge land reads them in In Review", () => {
  const builder = { progress: 'Running tests', words: 'build stopped by orchestrator', at: ago(1), stale: true, alive: false, silentSince: ago(0.05), stopped: 'build stopped by orchestrator' };
  const html = workLines({ ...workCard, lane: 'progress', builder });
  assert.match(html, /<div class="line3 sub agent in-progress"><span data-since="[^"]+" data-word="[^"]+">build stopped by orchestrator \(\d+m\)<\/span><\/div>/);
  assert.doesNotMatch(html, /it-pulse|Running tests/);
  const review = workLines({ ...workCard, lane: 'review', builder: null, next: 'Verified: tap Merge to land it on main', landStopped: { words: 'land stopped by orchestrator', at: ago(0.05) } });
  assert.match(review, /<div class="line3 sub"><span data-since="[^"]+" data-word="[^"]+">land stopped by orchestrator \(\d+m\)<\/span><\/div>/);
});

test("a refused Start's reason takes the card's status line, in place of its next step", () => {
  const reason = "Couldn't start: it's blocked. Unblock it, then tap Start.";
  const html = workLines({ ...workCard, lane: 'todo', builder: null, next: 'Grill the notes', refusal: reason, refusedAt: ago(1) });
  assert.match(html, /<div class="line3 sub refused"><span data-since="[^"]+" data-word="[^"]+">Couldn&#39;t start: it&#39;s blocked\. Unblock it, then tap Start\. \(1h\)<\/span><\/div>/);
  assert.doesNotMatch(html, /Next: /);
});

// docs/adr/2026-11-06-0038-a-progress-bar-pulses-one-step-at-a-time.md
test("one progress bar draws every bar: count steps, done of them filled, the one running step at now pulsing, a percent filling the next, dim and tone", () => {
  const bar = (strip) => /<span[^>]*>(.*)<\/span>/.exec(ui.progressBar(strip))[1].match(/<i class="\w*"(?: style="[^"]*")?><\/i>/g).join('');
  assert.equal(ui.progressBar(null), '');
  assert.equal(ui.progressBar({ count: 3, done: 2, now: 1, label: 'B <2>' }),
    '<span class="phase-bars" role="img" aria-label="B &lt;2&gt;" title="B &lt;2&gt;"><i class="done"></i><i class="now"></i><i class=""></i></span>');
  assert.equal(ui.progressBar({ count: 3, done: 0, percent: 30, label: 'x' }),
    '<span class="phase-bars" role="img" aria-label="x" title="x"><i class="fill" style="--p:30%"></i><i class=""></i><i class=""></i></span>');
  assert.equal(bar({ count: 4, done: 4, label: 'x' }), '<i class="done"></i>'.repeat(4));
  assert.equal(bar({ count: 4, done: 0, label: 'x' }), '<i class=""></i>'.repeat(4));
  // A dimmed bar is written without its pulse, so the markup, not CSS, says nothing pulses.
  assert.equal(ui.progressBar({ count: 3, done: 2, now: 1, dim: true, label: 'x' }),
    '<span class="phase-bars dim" role="img" aria-label="x" title="x"><i class="done"></i><i class="done"></i><i class=""></i></span>');
  // now is one index, so a bar never draws two pulsing steps, whatever it is given.
  for (let count = 1; count <= 5; count++) {
    for (let done = 0; done <= count; done++) {
      for (const now of [undefined, ...Array.from({ length: count }, (_, i) => i)]) {
        for (const percent of [undefined, 40]) {
          const html = ui.progressBar({ count, done, now, percent, label: 'x' });
          assert.equal((html.match(/<i /g) || []).length, count);
          assert.ok((html.match(/class="now"/g) || []).length <= 1, html);
        }
      }
    }
  }
});

// docs/adr/2026-11-06-0038-a-progress-bar-pulses-one-step-at-a-time.md
test("every pulse beats on one clock: a pulse animation starting anywhere on the page is set to the document timeline's origin, so the bar's running step and its card's status dot blink together and a redraw never restarts the beat", () => {
  const anim = (animationName) => ({ animationName, startTime: 812 });
  for (const name of ['pulse', 'pulse-fill', 'sb-pulse', 'send-pulse']) {
    const own = anim(name);
    const other = anim('spin');
    ui.onePulse({ animationName: name, target: { getAnimations: () => [own, other] } });
    assert.deepEqual([own.startTime, other.startTime], [0, 812], name);
  }
  const ping = anim('spin');
  ui.onePulse({ animationName: 'spin', target: { getAnimations: () => [ping] } });
  assert.equal(ping.startTime, 812, 'other animations keep their own start');
  const heard = [];
  const ctx = vm.createContext({ Date: PageDate, document: { addEventListener: (type, fn) => heard.push([type, fn]) } });
  vm.runInContext(fs.readFileSync(new URL('./public/ui-progress-bar.js', import.meta.url), 'utf8'), ctx);
  assert.deepEqual(heard.map(([type, fn]) => [type, fn === ctx.BoardUI.onePulse]), [['animationstart', true]]);
});

// docs/adr/2026-11-03-2024-every-in-progress-card-shows-its-phase-bars.md
test('every In Progress card shows its three phase bars: empty before a phase, filled to the phase reached, all filled in review or reopened, dimmed while it waits on something other than a builder', () => {
  const laneSince = '2020-01-01T10:00:00.000Z';
  const card = { ...workCard, lane: 'progress', laneSince, builder: null, next: null };
  const working = { progress: 'Working · the limiter', words: 'Working · the limiter', phase: 'working', at: null };
  const questions = { questions: { open: 2, first: 'q1' }, action: { kind: 'questions', url: 'questions.html#q1', label: 'Answer 2 questions' } };
  const strip = (it) => {
    const m = workLines(it).match(/<span class="phase-bars( dim)?" role="img" aria-label="([^"]*)" title="\2">((?:<i class="\w*"><\/i>){3})<\/span>/);
    return m && { dim: Boolean(m[1]), label: m[2], bars: [...m[3].matchAll(/class="(\w*)"/g)].map((b) => b[1] || '-').join(' ') };
  };
  const cases = [
    [{ builder: { progress: null, words: 'starting', phase: null, at: null } }, { dim: false, label: 'Starting, no step yet', bars: '- - -' }],
    [{ builder: { ...working, phase: 'reading' } }, { dim: false, label: 'Reading, step 1 of 3', bars: 'now - -' }],
    [{ builder: working }, { dim: false, label: 'Working, step 2 of 3', bars: 'done now -' }],
    [{ builder: { ...working, phase: 'verifying' } }, { dim: false, label: 'Verifying, step 3 of 3', bars: 'done done now' }],
    [{ builder: { ...working, stale: true } }, { dim: false, label: 'Working, step 2 of 3', bars: 'done now -' }],
    [{ waitsOn: 'checking' }, { dim: false, label: 'Verifying, step 3 of 3', bars: 'done done now' }],
    [{ builder: working, ...questions }, { dim: true, label: 'Working, step 2 of 3, waiting on your answers', bars: 'done done -' }],
    [{ reachedPhase: 'working', ...questions }, { dim: true, label: 'Stopped at working, step 2 of 3, waiting on your answers', bars: 'done done -' }],
    [{ reopened: true, reachedPhase: 'working' }, { dim: true, label: 'Reopened, all 3 steps done', bars: 'done done done' }],
    [{ reachedPhase: 'verifying', next: 'Fix the failing CI' }, { dim: true, label: 'Stopped at verifying, step 3 of 3', bars: 'done done done' }],
    [{}, { dim: true, label: 'No step yet', bars: '- - -' }],
    [{ builder: { kind: 'install', progress: null, words: 'starting', phase: null, at: null }, reachedPhase: 'verifying' }, { dim: false, label: 'Stopped at verifying, step 3 of 3', bars: 'done done done' }],
  ];
  for (const [extra, want] of cases) assert.deepEqual(strip({ ...card, ...extra }), want, JSON.stringify(extra));
  for (const off of [{ lane: 'todo', builder: working }, { lane: 'done', reopened: false }, { lane: 'review' }, { builder: { ...working, planner: true } }]) {
    assert.doesNotMatch(workLines({ ...card, ...off }), /phase-bars/, JSON.stringify(off));
  }
  assert.match(workLines(card, { unread: 1 }), /<\/time><span class="sep"> · <\/span><span class="phase-bars dim"[^>]*>.*<\/span><\/div><div class="line6 sub card-alert"><span class="card-unread">1 new message<\/span><\/div>/);
  const drawn = workLines({ ...card, builder: working }, { unread: 2 });
  assert.match(drawn, /<div class="line3 sub agent in-progress"><span><span class="it it-current"><span class="it-i it-pulse" aria-hidden="true"><\/span><\/span>Working · the limiter<\/span><\/div>/);
  assert.equal(drawn.match(/phase-bars/g).length, 1);
});

// docs/adr/2026-11-03-1551-planners-and-implementers-are-two-kinds-of-agent.md,
// docs/adr/2026-11-04-2300-each-lane-is-a-queue-for-the-orchestrator.md
test("a planner's line on a card is marked planner, keeping its dot, where a running grill or prototype draws no bar; a card owing a brief reads its word in the same blue line, with its dot, until the planner's line takes it", () => {
  const planner = { progress: 'Prototyping · the options', words: 'Prototyping · the options', kind: 'prototype', phase: null, at: null, planner: true };
  for (const [lane, tone] of [['todo', 'in-todo'], ['progress', 'in-progress']]) {
    const html = workLines({ ...workCard, lane, laneSince: '2020-01-01T10:00:00.000Z', builder: planner });
    assert.match(html, new RegExp(`<div class="line3 sub agent planner ${tone}"><span><span class="it it-current"><span class="it-i it-pulse" aria-hidden="true"></span></span>Prototyping · the options</span></div>`));
    assert.doesNotMatch(html, /Building/);
  }
  // docs/adr/2026-11-11-1200-every-lane-has-phases.md: a Todo card's grill or prototype reads as its phase word instead.
  for (const kind of ['prototype', 'grill']) assert.doesNotMatch(workLines({ ...workCard, lane: 'todo', laneSince: '2020-01-01T10:00:00.000Z', builder: { ...planner, kind } }), /phase-bars/);
  assert.doesNotMatch(workLines({ ...workCard, lane: 'progress', laneSince: '2020-01-01T10:00:00.000Z', builder: planner }), /phase-bars/, 'no dashes in In Progress');
  const line = (it) => /<div class="line3 sub agent planner in-todo">.*?<\/span><\/span>([^<]*)<\/span><\/div>/.exec(workLines({ ...workCard, lane: 'todo', laneSince: '2020-01-01T10:00:00.000Z', ...it }))?.[1];
  // docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md
  const blue = (it) => /<div class="line3 sub agent planner"><span[^>]*><span class="it it-current"><span class="it-i it-pulse" aria-hidden="true"><\/span><\/span>([^<]*)<\/span><\/div>/.exec(workLines({ ...workCard, lane: 'todo', laneSince: '2020-01-01T10:00:00.000Z', ...it }))?.[1];
  // A brief being written has its planner's blue (docs/adr/2026-12-26-0930-a-builders-line-starts-at-its-briefing.md).
  for (const word of ['briefing grill…', 'briefing prototype…']) {
    assert.equal(blue({ planning: { words: word, since: ago(1), briefing: true }, waits: [{ kind: 'brief', since: '2020-01-01T10:00:00.000Z', picked: null, next: 'x' }] }), `${word} (1h)`, 'before the wait on the orchestrator');
  }
  assert.equal(blue({ grilling: true }), undefined, 'a request alone reads no word');
  assert.doesNotMatch(workLines({ ...workCard, lane: 'todo', laneSince: '2020-01-01T10:00:00.000Z', grilling: true }), /briefing/);
  assert.equal(line({ grilling: true }), undefined);
  assert.equal(line({}), undefined);
});

// docs/adr/2026-11-04-2300-each-lane-is-a-queue-for-the-orchestrator.md
test("a card idle on the orchestrator reads waiting for orchestrator with how long in its lane's colour, picked up in an earlier turn or not", () => {
  const minutes = (n) => new Date(NOW - n * 60000).toISOString();
  const status = (it) => /<div class="line3 sub agent ([\w -]+)"><span(?: class="gray-pulse")? data-since="[^"]+" data-word="[^"]+">(.*?)<\/span><\/div>/.exec(workLines({ ...workCard, laneSince: '2020-01-01T10:00:00.000Z', ...it }))?.slice(1);
  const waiting = { kind: 'calls', since: minutes(14), picked: null, next: 'x' };
  // With the grey pulse, as what the owner sends has.
  const idle = `${ui.iconText('pulse', 'current', '')}waiting for orchestrator (14m)`;
  assert.deepEqual(status({ lane: 'progress', waitsOn: 'checking', waits: [waiting] }), ['in-progress waiting-gray', idle]);
  // docs/adr/2026-12-02-0137-thinking-shows-only-while-the-sessions-turn-holds-the-wait.md: a pickup no turn holds
  // any more reads no orchestrator review.
  assert.deepEqual(status({ lane: 'progress', waitsOn: 'checking', waits: [{ ...waiting, picked: minutes(3) }] }), ['in-progress waiting-gray', idle]);
  // The browser never reads the usage pause: the orchestrator's marks read the same under it.
  ui.usagePause = () => ({ state: 'paused' });
  assert.deepEqual(status({ lane: 'progress', waitsOn: 'checking', waits: [waiting] }), ['in-progress waiting-gray', idle]);
  assert.doesNotMatch(ui.threadMessages([{ ts: '2020-01-01T10:00:00Z', who: 'love', kind: 'item-message', text: 'x', eventId: 'e1', state: 'working' }]), /paused/);
  ui.usagePause = null;
  assert.deepEqual(status({ lane: 'todo', refusal: 'Couldn’t start', waits: [{ ...waiting, kind: 'refused' }] }), ['in-todo waiting-gray', idle]);
  // docs/adr/2026-11-05-0802-todo-has-no-queue.md: a Start message's card waits like any other.
  assert.deepEqual(status({ lane: 'progress', waits: [{ ...waiting, kind: 'implement' }] }), ['in-progress waiting-gray', idle]);
  // A running builder keeps its own line while its ask waits.
  assert.deepEqual(status({ lane: 'progress', builder: { progress: 'Building · x', words: 'Building · x', phase: 'building', at: minutes(2) }, waits: [{ ...waiting, kind: 'ask' }] }),
    ['in-progress', '<span class="it it-current"><span class="it-i it-pulse" aria-hidden="true"></span></span>Building · x (2m)']);
  // docs/adr/2026-11-06-0200-the-board-rebases-a-conflicting-pr-with-a-headless-run.md: a rebase run's hand-back, In
  // Review, reads its own failure line above the wait.
  const failed = workLines({ ...workCard, laneSince: '2020-01-01T10:00:00.000Z', lane: 'review', waitsOn: 'checking', waits: [waiting], rebaseFailed: 'Rebase failed in 2 files · <both sides>', rebaseFailedAt: minutes(14) });
  assert.match(failed, /<div class="line3 sub"><span data-since="[^"]+" data-word="[^"]+">Rebase failed in 2 files · &lt;both sides&gt; \(14m\)<\/span><\/div><div class="line3 sub agent in-review waiting-gray"><span class="gray-pulse" data-since="[^"]+" data-word="[^"]+">.*?waiting for orchestrator \(14m\)<\/span><\/div>/);
});

// docs/adr/2026-11-15-1700-a-card-reads-thinking-from-its-events-delivery-until-the-orchestrator-writes.md
test("a card waiting on the orchestrator reads thinking, counting from its pickup in the session's turn, and waiting otherwise", () => {
  const minutes = (n) => new Date(NOW - n * 60000).toISOString();
  const html = (it) => workLines({ ...workCard, laneSince: '2020-01-01T10:00:00.000Z', lane: 'todo', ...it });
  const reply = { kind: 'reply', since: minutes(14), picked: minutes(3), next: 'x' };
  assert.match(html({ waits: [reply], working: true, workingSince: minutes(3) }),
    /<div class="line3 sub agent"><span class="thinking" data-since="[^"]+" data-word="thinking…"><span class="it it-current"><span class="it-i it-pulse" aria-hidden="true"><\/span><\/span>thinking… \(3m\)<\/span><\/div>/);
  // Not handed over yet: waiting for orchestrator, grey.
  assert.match(html({ waits: [{ ...reply, picked: null }] }), /waiting-gray"><span [^>]+>.*?waiting for orchestrator \(14m\)/);
  // Picked up in an earlier turn, the wait still open: waiting for orchestrator, never orchestrator review.
  assert.match(html({ waits: [reply] }), /waiting-gray"><span [^>]+>.*?waiting for orchestrator \(14m\)/);
  assert.doesNotMatch(html({ waits: [reply] }), /orchestrator review/i);
  // A card with no wait reads thinking with its count too.
  assert.match(html({ working: true, workingSince: minutes(3) }), /<div class="line3 sub agent"><span class="thinking" data-since="[^"]+" data-word="thinking…">.*thinking… \(3m\)/);
});

// docs/adr/2026-11-06-0145-every-run-takes-its-lanes-colour.md
test("a run's line, dot and bar take its card's lane colour: grey in Todo, orange in In Progress, blue in In Review, where a rebase run is a line with no bar", () => {
  const at = new Date(NOW - 2 * 60000).toISOString();
  const lineClass = (it) => /<div class="line3 sub agent([\w -]*)">/.exec(workLines({ ...workCard, laneSince: '2020-01-01T10:00:00.000Z', ...it }))?.[1].trim();
  const rebase = { ...workCard, laneSince: '2020-01-01T10:00:00.000Z', lane: 'review', builder: { progress: 'Rebasing onto main', words: 'Rebasing onto main', phase: null, at } };
  assert.equal(lineClass(rebase), 'in-review');
  assert.doesNotMatch(workLines(rebase), /phase-bars/);
  assert.equal(lineClass({ lane: 'review', waitsOn: 'checking', waits: [{ kind: 'calls', since: at, picked: at, next: 'x' }] }), 'in-review waiting-gray');
});

test("a builder line shows the progress and its age, not who is building", () => {
  const at = new Date(NOW - 4 * 60000).toISOString();
  const line = (b) => text(ui.builderLine(b));
  assert.equal(line({ words: 'Testing · the limiter', at }), 'Testing · the limiter (4m)');
  assert.equal(line({ words: 'starting', at }), 'starting (4m)');
  assert.equal(line({ words: 'starting', at: null }), 'starting');
  assert.equal(line({ words: 'stopped', at, alive: false }), 'stopped (4m)');
  assert.equal(line({ words: 'build stopped by orchestrator', at, silentSince: new Date(NOW - 2 * 60000).toISOString(), stopped: 'build stopped by orchestrator' }), 'build stopped by orchestrator (2m)');
  assert.equal(line({ words: 'Making changes', at: null }), 'Making changes');
});

// docs/adr/2026-11-12-0228-new-asks-sit-in-a-new-strip-above-the-lanes.md
test("an ask in the New strip reads the owner's whole message, then whether it was moved or edited and a grey waiting… or a blue thinking…, with delete; an ingested one links to its card, in blue, with Dismiss", () => {
  const sent = ago(1);
  const ask = (extra) => ({ kind: 'work', id: 'T-3', key: 'w/T-3', ref: 'T-3', isNew: true, created: sent, ask: { eventId: 'a1', askedAt: sent, canEdit: true, text: 'Fix <it>\nand more', files: [], ...extra } });
  const strip = (items, merges = []) => ui.newStrip(ui.newEntries({ items, merges }, {}));
  const entryText = (html) => text(html.split('<div class="list">')[1]);
  // docs/adr/2026-11-15-0730-a-new-task-is-triaged-in-one-command-before-it-is-investigated.md: grey "waiting…", with no
  // dot, counting up from the ask, until the orchestrator picks the task up, then the blue "thinking…".
  const triaging = '<span class="pickup-wait gray-pulse" data-since="[^"]+" data-word="waiting…"><span class="it it-current"><span class="it-i it-pulse" aria-hidden="true"></span></span>waiting…(?: \\([^)]+\\))?</span>';
  assert.match(strip([ask({ state: 'waiting' })]), /<div class="new-msg md"><p>Fix &lt;it&gt;<br>and more<\/p><\/div>/);
  assert.match(strip([ask({ state: 'waiting' })]), new RegExp(triaging));
  assert.match(strip([ask({ state: 'working', edited: true })]), /<div class="new-line sub"><span class="new-time">[^<]+<\/span> · Edited · <span class="new-thinking"><span class="it it-current"><span class="it-i it-pulse" aria-hidden="true"><\/span><\/span>thinking…<\/span><\/div>/);
  // docs/adr/2026-11-14-2340-handoff-moves-a-ticket-to-another-board-and-leaves-a-pointer.md: a handed ask's source
  // line links the card it came from, and the sender's note is quoted under the message.
  const handed = strip([ask({ state: 'waiting', from: { words: '/orch · A1', link: '/orch/#selectedCard=w%2FA1' }, note: 'Yours <now>' })]);
  assert.match(entryText(handed), /From \/orch · A1 · waiting…(?: \([^)]+\))?$/);
  assert.match(handed, /<a class="new-source" href="\/orch\/#selectedCard=w%2FA1">From \/orch · A1<\/a>/);
  assert.match(handed, /<div class="new-msg md"><p>Fix &lt;it&gt;<br>and more<\/p><\/div><\/div><button[^>]*><\/button><\/div><blockquote class="quote new-note">Yours &lt;now&gt;<\/blockquote>/);
  assert.doesNotMatch(strip([ask({ state: 'waiting' })]), /new-note|new-source/);
  // The thinking line is info, blue (AGENTS.md colour priority), dot and word.
  const style = boardCss;
  assert.match(style, /\.new-entry \.new-thinking \{ color: var\(--color-info\);/);
  assert.doesNotMatch(style, /\.new-entry \.new-thinking \{[^}]*--color-notice/);
  // docs/adr/2026-11-13-0000-a-new-strip-entry-shows-its-time-first.md: the footer starts with the ask's time, as a thread reply's does.
  assert.match(entryText(strip([ask({ state: 'waiting' })])), new RegExp(`${ui.time(sent)} · waiting…(?: \\([^)]+\\))?$`));
  assert.deepEqual([...strip([ask({ state: 'waiting' })]).matchAll(/data-(card-bump|edit|withdraw|dismiss-new)="([^"]+)"/g)].map((m) => [m[1], m[2]]), [['withdraw', 'a1']]);
  // Ingested: a line to the card it became or was added to, and Dismiss, which carries the card's key and the ingest's time.
  const made = { kind: 'work', id: 'T-3', key: 'w/T-3', ref: 'T-3', title: 'fix: <header>', fromAsk: 'a1', created: sent, ingested: { at: ago(0.5), text: 'Fix it' } };
  const html = strip([made], [{ key: 'w/T-2', ref: 'T-2', at: ago(0.2), id: 'a2', askedAt: ago(0.8), message: 'Also this' }]);
  assert.deepEqual([...html.matchAll(/class="new-link" href="([^"]+)" data-dismiss-new="([^"]+)" data-at="[^"]+">(.*?)<\/a>/g)].map((m) => [m[1], m[2], text(m[3])]),
    [['#selectedCard=w%2FT-3', 'w/T-3', 'Ticket created: T-3'], ['#selectedCard=w%2FT-2', 'w/T-2', 'Added to T-2']], 'following the link reads the task up to the ingest');
  assert.deepEqual([...html.matchAll(/data-dismiss-new="([^"]+)" data-at="[^"]+" aria-label="Dismiss"/g)].map((m) => m[1]), ['w/T-3', 'w/T-2']);
  assert.doesNotMatch(html, /data-edit|data-withdraw/);
  // A card read since its ingest has no entry.
  assert.equal(ui.newEntries({ items: [made], merges: [] }, { 'w/T-3': ago(0.1) }).length, 0);
});

// docs/adr/2026-12-02-2120-a-new-entrys-footer-is-grey-and-only-its-outcome-link-blue.md
test("a New entry's footer is grey, and only the outcome link blue", () => {
  const sent = ago(1);
  const waiting = { kind: 'work', id: 'T-4', key: 'w/T-4', ref: 'T-4', isNew: true, created: sent, ask: { eventId: 'a3', askedAt: sent, text: 'Wait', files: [], state: 'waiting' } };
  const made = { kind: 'work', id: 'T-3', key: 'w/T-3', ref: 'T-3', fromAsk: 'a1', created: sent, ingested: { at: ago(0.5), text: 'Fix it' } };
  const merge = { key: 'w/T-2', ref: 'T-2', at: ago(0.2), id: 'a2', askedAt: sent, message: 'Also this' };
  const entries = ui.newEntries({ items: [waiting, made], merges: [merge] }, {});
  const html = ui.newStrip(entries);
  assert.doesNotMatch(html, /new-done/);
  assert.deepEqual([...html.matchAll(/<a class="new-link"[^>]*>(.*?)<\/a>/g)].map((m) => text(m[1])).sort(), ['Added to T-2', 'Ticket created: T-3']);
  const style = boardCss;
  assert.match(style, /\.new-entry \.new-time \{ color: var\(--muted\); font-weight: 400; \}/);
  assert.match(style, /\.new-done, \.new-link \{ color: var\(--color-info\);/);
});

// docs/adr/2026-11-12-2345-a-haiku-router-files-each-incoming-request-on-a-board.md
test("the hub's Routed section is the New strip under its own head: each row links to its card, the reason on a muted second line, with Dismiss on each routed one", () => {
  const at = ago(3);
  const rows = [
    { id: 'q1', at, text: 'held one', via: 'slack', by: 'Quinn', waiting: true },
    { id: 'r1', at, text: 'checkout <500s>', via: 'slack', by: 'Maya', reason: 'checkout is the shop', to: { route: 'shop', ref: 'T-5', title: 'Checkout 500s', href: '/shop/#selectedCard=items%2FT-5' } },
    { id: 'r2', at, text: 'rename it', via: 'slack', by: 'Sam', reason: 'nearest board', to: { route: 'shop', ref: null, title: null, href: '/shop/#selectedCard=ask%3Ae2' }, moved: { route: 'other', ref: 'T-9', title: 'Rename', href: '/other/#selectedCard=items%2FT-9' } },
    { id: 'r3', at, text: 'also this', via: 'slack', by: 'Sam', reason: 'same work', to: { route: 'shop', ref: 'T-5', title: 'Checkout 500s', href: '/shop/#selectedCard=items%2FT-5', into: true } },
  ];
  const html = ui.newStrip(rows.map((routed) => ({ id: routed.id, routed })), { label: 'Routed' });
  assert.match(html, /<summary><span class="lane-name">Routed<\/span><span class="count">4<\/span><\/summary>/);
  assert.match(html, /<div class="new-msg md"><p>checkout &lt;500s&gt;<\/p><\/div>/);
  assert.deepEqual([...html.matchAll(/class="new-link" href="([^"]+)"[^>]*>(.*?)<\/a>/g)].map((m) => [m[1], text(m[2])]), [
    ['/shop/#selectedCard=items%2FT-5', 'Routed to /shop T-5 · Checkout 500s'],
    ['/other/#selectedCard=items%2FT-9', 'Moved to /other T-9 · Rename'],
    ['/shop/#selectedCard=items%2FT-5', 'Added to /shop T-5 · Checkout 500s'],
  ]);
  const whys = [...html.matchAll(/<div class="new-line sub new-why">(.*?)<\/div>/g)].map((m) => text(m[1]));
  assert.deepEqual(whys, ['Quinn · Slack', 'Maya · Slack — checkout is the shop', 'Sam · Slack — was routed to /shop: nearest board', 'Sam · Slack — same work']);
  const firsts = [...html.matchAll(/<div class="new-line sub[^"]*">(<span class="new-time">.*?)<\/div>/g)].map((m) => text(m[1]));
  assert.equal(firsts.length, 4, 'every row opens its first line with its time');
  assert.ok(firsts.every((f) => f.startsWith(`${ui.time(at)} · `)));
  assert.match(html, /pickup-wait/, 'a queued request reads waiting…');
  assert.doesNotMatch(html, /data-dismiss-new|data-edit|data-withdraw/);
  const entry = (id) => html.split('<div class="new-entry"').find((e) => e.includes(`data-new="${id}"`));
  assert.doesNotMatch(entry('q1'), /data-dismiss-row|new-dismiss/, 'a waiting row has neither X nor a dismissing link');
  for (const id of ['r1', 'r2', 'r3']) {
    assert.match(entry(id), new RegExp(`<button type="button" class="ghost icon new-dismiss" data-dismiss-row="${id}" aria-label="Dismiss"`));
    assert.match(entry(id), new RegExp(`<a class="new-link" href="[^"]+" data-dismiss-row="${id}">`), 'following the link dismisses too');
  }
});

// docs/adr/2026-11-21-2300-each-board-takes-a-routed-ask-or-passes-it-down-haikus-ranking.md
test("the hub's New strip: an ask still routing reads trying with each pass; one no board took shows the passes, Haiku's answer and a board picker; a placed one links where you put it", () => {
  const at = ago(3);
  const passed = [{ route: 'flight-control', reason: 'not this repo' }];
  const three = [...passed, { route: 'kickflip-site', reason: 'a website' }, { route: 'hub-orchestrator', reason: 'a macOS question' }];
  const places = [{ route: 'kickflip-site', title: 'Kickflip site' }, { route: 'hub-orchestrator', title: 'Hub <orchestrator>' }];
  const rows = [
    { id: 't1', at, text: 'which Mac?', via: 'hub', by: 'love', reason: 'site', trying: true, passed, to: { route: 'kickflip-site', ref: 'T-1', title: 'which Mac?', href: '/kickflip-site/#selectedCard=items%2FT-1' } },
    { id: 'u1', at, text: 'keep my Mac awake?', via: 'hub', by: 'love', reason: 'hub', unplaced: true, passed, answer: { text: 'Run it under caffeinate -i.', at, slack: false }, places, to: { route: 'hub-orchestrator', ref: null, title: null, href: '/hub-orchestrator/#selectedCard=ask%3Ae4' } },
    { id: 'u2', at, text: 'same, from Slack', via: 'slack', by: 'Maya', link: 'https://slack.com/x', reason: 'hub', unplaced: true, passed: three, answer: { text: 'Run it under caffeinate -i.', at, slack: true }, places, to: { route: 'hub-orchestrator', ref: null, title: null, href: '/hub-orchestrator/#selectedCard=ask%3Ae5' } },
    { id: 'u3', at, text: 'answering', via: 'hub', by: 'love', reason: 'hub', unplaced: true, passed, answer: null, places, to: { route: 'hub-orchestrator', ref: null, title: null, href: '/x' } },
    { id: 'u4', at, text: 'no answer', via: 'hub', by: 'love', reason: 'hub', unplaced: true, passed, answer: null, answerError: 'claude -p timed out', places, to: { route: 'hub-orchestrator', ref: null, title: null, href: '/x' } },
    { id: 'p1', at, text: 'placed', via: 'hub', by: 'love', reason: 'you put it here after no board took it', placed: true, passed, to: { route: 'kickflip-site', ref: 'T-7', title: 'placed', href: '/kickflip-site/#selectedCard=items%2FT-7' } },
  ];
  const html = ui.newStrip(rows.map((routed) => ({ id: routed.id, routed })), { label: 'New' });
  const entry = (id) => html.split('<div class="new-entry"').find((e) => e.includes(`data-new="${id}"`));
  assert.match(text(entry('t1')), /Trying \/kickflip-site…/);
  assert.match(entry('t1'), /class="routed-trying"/, 'trying reads orange, as work does');
  assert.match(text(entry('t1')), /\/flight-control passed: not this repo/);
  assert.doesNotMatch(entry('t1'), /data-dismiss-row/, 'no X while it routes');
  assert.match(text(entry('u1')), /Answered by Haiku/);
  assert.match(text(entry('u1')), /No board took this · \/flight-control: not this repo/);
  assert.match(entry('u1'), /<div class="routed-reply"><div class="routed-reply-from">Router · Haiku<\/div><p>Run it under caffeinate -i\.<\/p><\/div>/);
  assert.match(entry('u1'), /<select class="routed-place" data-place-row="u1" aria-label="Put on a board"><option value="" selected disabled>Put on a board…<\/option><option value="kickflip-site">\/kickflip-site<\/option><option value="hub-orchestrator">\/hub-orchestrator<\/option><\/select>/);
  assert.match(entry('u1'), /data-dismiss-row="u1" aria-label="Dismiss"/);
  assert.doesNotMatch(entry('u1'), /Slack thread/);
  assert.match(entry('u2'), /<details class="routed-passes"><summary>No board took this · 3 passed<\/summary>/, 'three passes or more fold to a count');
  assert.match(entry('u2'), /<a class="routed-slack" href="https:\/\/slack.com\/x" target="_blank" rel="noopener">Answer also posted in its Slack thread<\/a>/);
  assert.match(text(entry('u3')), /Haiku is answering…/);
  assert.match(entry('u3'), /data-place-row="u3"/, 'it can be placed before the answer comes');
  assert.match(text(entry('u4')), /Haiku couldn't answer: claude -p timed out/);
  assert.match(entry('u4'), /class="routed-fault"/);
  assert.deepEqual([...entry('p1').matchAll(/class="new-link" href="([^"]+)"[^>]*>(.*?)<\/a>/g)].map((m) => [m[1], text(m[2])]), [['/kickflip-site/#selectedCard=items%2FT-7', 'Placed on /kickflip-site T-7 · placed']]);
  assert.match(text(entry('p1')), /love · hub — you put it here after no board took it/);
});

const lines = (html) => html.split('<div class="line').slice(1).map((l) => text('<div class="line' + l));
const workCard = { kind: 'work', key: 'w/B5', id: 'B5', ref: 'B5', title: 'Five', internal: false, ownerBlock: null, threadCount: 4,
  ticket: { id: 'ENG-1', url: 'https://linear.app/x/ENG-1', source: 'linear' }, pr: { ...openPR, isDraft: true, status: 'draft' }, prs: [{ ...openPR, isDraft: true, status: 'draft' }], reviewers: ['Jamie'], review: { Jamie: { state: 'unsent' } },
  questions: null, builder: null, working: false, next: 'Waiting for PR reviewers' };

test('ticket badges use the board source and link out', () => {
  for (const [source, id, url] of [['github', '#9', 'https://github.com/o/r/issues/9'], ['linear', 'ENG-9', 'https://linear.app/another/issue/ENG-9']]) {
    const card = { ...workCard, ticket: { source, id, url } };
    const html = workLines(card);
    assert.match(html, new RegExp(`>${id.replace('#', '#')}<`));
    assert.ok(html.includes(`href="${url}"`));
    assert.ok(html.indexOf('target="_blank"') >= 0 && html.indexOf('target="_blank"') < html.indexOf('</a>'));
    assert.doesNotMatch(html, /ENG-1/);
  }
  const foreign = workLines({ ...workCard, ticket: { id: 'INT-4', url: null, source: null } });
  assert.match(foreign, /<span class="chip tone-quiet"[^>]*>INT-4<\/span>/);
  assert.doesNotMatch(foreign, /ENG-1|#4/);
});

// docs/adr/2026-11-14-1200-waves-are-dropped-deps-and-related-carry-order-and-grouping.md
test('a card names no wave or item file in any lane', () => {
  for (const lane of ['todo', 'progress', 'review', 'done']) {
    assert.doesNotMatch(workLines({ ...workCard, lane, wave: { slug: 'w', title: 'Search' }, fileLabel: 'Search', fileTitle: 'Search' }), /Wave: |Search/);
  }
});

test('a work card reads its title, then its next step or builder, its chips, and last its time line with what blocks it, its open questions or Action needed, and its unread messages', () => {
  assert.deepEqual(lines(workLines(workCard, { unread: 2 })), ['ENG-1 Five', 'Next: Waiting for PR reviewers', 'repo#7 ● Jamie ●', '2 new messages']);
  assert.deepEqual(lines(workLines({ ...workCard, next: null, pr: null, prs: [], reviewers: [] }, { unread: 1 })), ['ENG-1 Five', '1 new message']);
  assert.doesNotMatch(text(workLines(workCard)), /B5|msg|unread|new/);
  const busy = { ...workCard, ownerBlock: { until: null }, builder: { progress: 'Running tests', words: 'Running tests', at: null } };
  assert.deepEqual(lines(workLines(busy)), ['ENG-1 Five', 'Running tests', 'repo#7 ● Jamie ●', 'blocked']);
  // The builder's risk is a Risk row on the open card, not a chip on the face.
  for (const risk of ['low', 'medium', 'high']) {
    assert.deepEqual(lines(workLines({ ...workCard, risk })), ['ENG-1 Five', 'Next: Waiting for PR reviewers', 'repo#7 ● Jamie ●']);
    assert.doesNotMatch(workLines({ ...workCard, risk }), /risk/);
  }
  const internal = { ...workCard, key: 'site/S3', id: 'S3', ref: 'INT-3', ticket: null, pr: null, prs: [], next: null };
  assert.deepEqual(lines(workLines(internal)), ['INT-3 Five']);
  assert.deepEqual(lines(workLines({ ...workCard, questions: { open: 1, first: 'q1' }, action: { kind: 'questions', url: 'questions.html#q1', label: 'Answer 1 question' } })),
    ['ENG-1 Five', 'Next: Waiting for PR reviewers', 'repo#7 ● Jamie ●', '1 open question']);
  assert.deepEqual(lines(workLines({ ...workCard, questions: { open: 1, first: 'q1' }, action: { kind: 'questions', url: 'questions.html#q1', label: 'Answer 1 question' } }, { unread: 3 })),
    ['ENG-1 Five', 'Next: Waiting for PR reviewers', 'repo#7 ● Jamie ●', '1 open question · 3 new messages']);
  const blocked = { ...internal, lane: 'todo', deps: ['S1', 'S2'], blockedBy: [{ key: 'site/S2', ref: 'INT-2' }] };
  assert.deepEqual(lines(workLines(blocked)), ['INT-3 Five', 'blocked by INT-2']);
  assert.match(workLines(blocked), /<div class="line6 sub card-time"><a class="card-blocked" href="#selectedCard=site%2FS2">blocked by INT-2<\/a><\/div>/);
  assert.match(workLines({ ...blocked, blockedBy: [{ key: 'site/S1', ref: 'INT-1' }, { key: 'site/S2', ref: 'INT-2' }] }), />blocked by INT-1<\/a><span class="sep">, <\/span><a class="card-blocked" href="#selectedCard=site%2FS2">INT-2<\/a>/);
  assert.deepEqual(lines(workLines({ ...blocked, blockedBy: [] })), ['INT-3 Five']);
  // docs/adr/2026-11-05-2358-nothing-waiting-on-the-orchestrator-is-missed.md: a condition reads on the time line.
  const until = { ...blocked, blockedBy: [], blockedUntil: 'the CI run on <main> is green' };
  assert.deepEqual(lines(workLines(until)), ['INT-3 Five', 'blocked until the CI run on <main> is green']);
  assert.match(workLines(until), /<div class="line6 sub card-time"><span class="card-blocked">blocked until the CI run on &lt;main&gt; is green<\/span><\/div>/);
  assert.match(workLines({ ...until, blockedBy: blocked.blockedBy }), />blocked by INT-2<\/a><span class="card-blocked"> and until the CI run on &lt;main&gt; is green<\/span><\/div>/);
  // docs/adr/2026-11-05-0802-todo-has-no-queue.md: a bumped blocked card waits for the pull; blocked by the owner too, it reads both (below).
  assert.match(workLines({ ...blocked, bumpedAt: '2026-11-05T10:00:00.000Z' }), /<a class="card-blocked" href="#selectedCard=site%2FS2">blocked by INT-2<\/a>/);
  assert.deepEqual(lines(workLines({ ...blocked, blockedBy: [], next: 'Answer 1 question', questions: { open: 1, first: 'q1' }, action: { kind: 'questions', url: 'questions.html#q1', label: 'Answer 1 question' } })),
    ['INT-3 Five', 'Next: Answer 1 question', '1 open question']);
  // docs/adr/2026-11-03-0301-build-on-a-blocked-card-queues-it.md: no bumped badge; a bumped card carries an orange
  // up arrow before its "…" (docs/adr/2026-12-14-1240-a-bumped-card-shows-an-orange-double-chevron.md).
  const laneSince = ago(2);
  const waiting = { ...workCard, lane: 'todo', deps: ['S2'], blockedBy: [{ key: 'site/S2', ref: 'INT-2' }], bumpable: true, bumpedAt: ago(1), ownerBlock: { until: null }, laneSince,
    questions: { open: 1, first: 'q1' }, action: { kind: 'questions', url: 'questions.html#q1', label: 'Answer 1 question' } };
  assert.deepEqual(lines(workLines(waiting, { unread: 1 })), ['ENG-1 Five', 'Next: Waiting for PR reviewers', 'repo#7 ● Jamie ●', `${ui.cardTime(laneSince)} · blocked · blocked by INT-2`, '1 open question · 1 new message']);
  const more = /<button type="button" class="ghost icon card-more" data-card-menu="w\/B5" aria-haspopup="menu" aria-expanded="false" aria-label="More" title="More">/;
  assert.match(workLines(waiting), more);
  assert.match(workLines(waiting), /<button type="button" class="ghost icon card-bump" data-card-bump="w\/B5" data-bumped aria-label="Bumped · tap to unbump" title="Bumped · tap to unbump"><span class="it it-current"><span class="it-i it-arrow-to-bar"[^]*?<path d="M5 3h14"\/><path d="m18 13-6-6-6 6"\/><path d="M12 7v14"\/>[^]*?<\/button><button type="button" class="ghost icon card-more"/);
  assert.match(workLines({ ...waiting, remindWhen: 'done' }), /card-bell[^]*card-bump[^]*card-more/, 'the bell, then the arrow, then the "…"');
  assert.doesNotMatch(workLines(waiting), /disabled|data-confirm="bump"/);
  assert.match(workLines({ ...waiting, bumpedAt: null }), more);
  assert.doesNotMatch(workLines({ ...waiting, bumpedAt: null }), /data-card-bump|card-bump/);
  // [What blocks a bumped task gets a soft bump](../docs/adr/2026-12-30-2234-what-blocks-a-bumped-task-gets-a-soft-bump.md)
  const soft = { ...waiting, bumpedAt: null, softBumps: [{ key: 'w/T-1', ref: 'T-1' }] };
  assert.match(workLines(soft), /<button type="button" class="ghost icon card-bump" data-card-bump="w\/B5" aria-label="Soft bump: blocks T-1, which is bumped · tap to bump" title="[^"]*"><span class="it it-current"><span class="it-i it-arrow-to-bar-outline"/);
  assert.match(workLines({ ...soft, softBumps: ['T-1', 'T-2', 'T-3'].map((ref) => ({ key: `w/${ref}`, ref })) }), /aria-label="Soft bump: blocks T-1, T-2 and T-3, which are bumped · tap to bump"/);
  assert.match(workLines({ ...soft, bumpedAt: ago(1) }), /data-bumped aria-label="Bumped · tap to unbump"/, 'its own bump shows as one');
  assert.match(ui.cardMenu(soft), /<span>Bump<\/span>/);
  assert.match(ui.cardMenu(waiting), /data-card-bump="w\/B5" data-bumped><span class="it it-current"><span class="it-i it-arrow-to-bar"/);
  assert.match(ui.cardMenu({ ...waiting, bumpedAt: null }), /data-card-bump="w\/B5"><span class="it it-current"><span class="it-i it-arrow-to-bar"/);
  // The card an ask became, once sorted, reads as any task: Task where its ticket would be, and no asked line.
  const fromAsk = { kind: 'work', key: 'w/T-3', id: 'T-3', ref: 'T-3', title: 'Fix it', pr: null, prs: [], deps: [], blockedBy: [], working: true };
  assert.deepEqual(lines(workLines(fromAsk)), ['T-3 Fix it', 'thinking…']);
  assert.deepEqual(lines(workLines(fromAsk, { unread: 2 })), ['T-3 Fix it', 'thinking…', '2 new messages']);
  // A checked card with no wait (stalled, or its call put to the owner) says no orchestrator is on it, unless the turn holds it.
  assert.deepEqual(lines(workLines({ ...internal, waitsOn: 'checking', next: 'Verify it' })), ['INT-3 Five', 'Next: Verify it']);
  assert.deepEqual(lines(workLines({ ...internal, waitsOn: 'checking', working: true, next: 'Verify it' })), ['INT-3 Five', 'thinking…']);
  // docs/adr/2026-11-14-0725-one-land-step-decides-a-verified-cards-land.md: a verified card reads its land's line, over
  // the orchestrator's wait: a hold in grey, a fault in red.
  const landing = (tone, words) => workLines({ ...internal, lane: 'progress', waitsOn: 'checking', landLine: { tone, words, since: ago(2) }, waits: [{ kind: 'checking', since: ago(5), picked: ago(4), next: 'x' }] });
  assert.deepEqual(lines(landing('quiet', 'Landing held: host busy')).slice(0, 2), ['INT-3 Five', 'Landing held: host busy (2h)']);
  assert.match(landing('quiet', 'Landing held: host busy'), /class="line3 sub agent waiting-gray"><span [^>]+>Landing held/);
  assert.match(landing('danger', 'Land failed: tests failed'), /class="line3 sub refused"><span [^>]+>Land failed: tests failed \(2h\)/);
  assert.match(landing('live', 'Lander running'), /class="line3 sub agent in-progress"><span [^>]+><span class="it it-current"><span class="it-i it-pulse"[^>]*><\/span><\/span>Lander running \(2h\)/);
  const followup = { ...workCard, key: 'w/ENG-7', id: 'ENG-7', ref: 'ENG-7', ticket: { id: 'ENG-7', url: 'u', source: 'linear' }, pr: null, prs: [], reviewers: [], next: null, lane: 'todo', deps: [], blockedBy: [] };
  assert.deepEqual(lines(workLines(followup)), ['ENG-7 Five']);
  assert.doesNotMatch(workLines(followup), /follow-up/);
});

test('a card blocked by many tasks names every one, and grows to fit its footer', () => {
  const blockedBy = Array.from({ length: 7 }, (_, i) => ({ key: `site/S${i + 10}`, ref: `INT-${i + 10}`, lane: 'todo' }));
  const card = { ...workCard, key: 'site/S3', id: 'S3', ref: 'INT-3', pr: null, prs: [], next: null, lane: 'todo', blockedBy };
  const html = workLines(card);
  assert.equal(lines(html).at(-1), 'blocked by INT-10 , INT-11 , INT-12 , INT-13 , INT-14 , INT-15 , INT-16');
  assert.doesNotMatch(html, /\+\d+ more/);
  // The footer is the card's own last row, and no rule on the card, its rows or its lane's list caps a height or clips.
  assert.match(html, /<div class="line6 sub card-time">[^]*INT-16[^]*<\/div>$/);
  const css = boardCss;
  for (const sel of ['.lane .list', '.item', '.item > summary', '.title-wrap', '.sub', '.line6']) {
    const body = css.match(new RegExp(`(^|\\n)${sel.replace(/[.>]/g, '\\$&')} \\{([^}]*)\\}`))[2];
    assert.doesNotMatch(body, /(^|[\s;])(max-)?height\s*:|overflow(-y)?\s*:\s*(clip|auto|scroll)|line-clamp/, `${sel} clips the card`);
  }
});

test("a card's time line shows when it came into its lane, never the time its lane sorts by", () => {
  const sortAt = ago(24 * 9);
  const laneSince = ago(24 * 2);
  for (const lane of ['todo', 'progress', 'review', 'done']) {
    const card = { ...workCard, lane, pr: null, prs: [], reviewers: [], next: null, sortAt };
    assert.match(workLines({ ...card, laneSince }), new RegExp(`<div class="line6 sub card-time"><time datetime="${laneSince}">`), lane);
    assert.doesNotMatch(workLines(card), /<time /, lane);
  }
});

test("a card's last line is the time it came into its lane, then the owner's block with no chip, then its unread messages, with no age badge", () => {
  const created = ago(24 * 5);
  const updatedAt = ago(30);
  const laneSince = ago(24 * 2);
  const card = { ...workCard, lane: 'todo', pr: null, prs: [], reviewers: [], next: null, created, updatedAt, laneSince };
  const last = (html) => lines(html).at(-1);
  assert.deepEqual(lines(workLines(card)), ['ENG-1 Five', ui.cardTime(laneSince)]);
  assert.match(workLines(card), new RegExp(`<div class="line6 sub card-time"><time datetime="${laneSince}">`));
  assert.deepEqual(lines(workLines(card, { unread: 3 })).slice(-2), [ui.cardTime(laneSince), '3 new messages']);
  assert.match(workLines(card, { unread: 3 }), /<div class="line6 sub card-alert"><span class="card-unread">3 new messages<\/span><\/div>$/);
  assert.doesNotMatch(text(workLines(card)), /days? ago/);

  const held = { ...card, ownerBlock: { until: null }, blocked: true };
  assert.deepEqual(lines(workLines(held)), ['ENG-1 Five', `${ui.cardTime(laneSince)} · blocked`]);
  assert.match(workLines(held), /<span class="card-owner-block" title="Blocked until you unblock it\.">blocked<\/span>/);
  assert.deepEqual(lines(workLines({ ...held, laneSince: null }, { unread: 1 })), ['ENG-1 Five', 'blocked', '1 new message']);
  const now = new Date(NOW);
  const at = (days, h, m) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, h, m);
  const clock = (d) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).replace(/\s?([AP]M)$/i, (_, x) => ` ${x.toLowerCase()}`);
  const heldTill = (d) => ({ ...held, ownerBlock: { until: d.toISOString() } });
  assert.deepEqual(lines(workLines(heldTill(at(2, 9, 0)), { unread: 2 })).slice(-2), [`${ui.cardTime(laneSince)} · blocked until ${at(2, 9, 0).toLocaleDateString([], { weekday: 'short' })} ${clock(at(2, 9, 0))}`, '2 new messages']);
  assert.equal(last(workLines(heldTill(at(0, 23, 59)))), `${ui.cardTime(laneSince)} · blocked until ${clock(at(0, 23, 59))}`);
  assert.equal(last(workLines(heldTill(at(6, 9, 0)))), `${ui.cardTime(laneSince)} · blocked until ${at(6, 9, 0).toLocaleDateString([], { weekday: 'short' })} ${clock(at(6, 9, 0))}`);
  assert.equal(last(workLines(heldTill(at(7, 9, 0)))), `${ui.cardTime(laneSince)} · blocked until ${at(7, 9, 0).toLocaleDateString([], { month: 'numeric', day: 'numeric' })}, ${clock(at(7, 9, 0))}`);
  assert.doesNotMatch(workLines(heldTill(at(2, 9, 0))), /class="chip[^"]*">blocked/);
});

// docs/adr/2026-11-03-0516-a-new-card-is-ready-grilling-or-prototyping.md
test("a ready card's time line reads ready in green ahead of its block and before its unread messages, and an unsorted work card shows its ticket", () => {
  const laneSince = ago(24 * 2);
  const card = { ...workCard, lane: 'todo', pr: null, prs: [], reviewers: [], next: null, laneSince };
  const html = workLines({ ...card, ownerBlock: { until: null }, phase: 'ready' }, { unread: 2 });
  assert.deepEqual(lines(html).slice(-2), [`${ui.cardTime(laneSince)} · ready · blocked`, '2 new messages']);
  const open = workLines({ ...card, ready: true, phase: 'ready' }, { unread: 2 });
  assert.deepEqual(lines(open).slice(-2), [`${ui.cardTime(laneSince)} · ready`, '2 new messages']);
  assert.match(open, /<span class="card-phase ph-success">ready<\/span><\/div><div class="line6 sub card-alert"><span class="card-unread">/);
  assert.doesNotMatch(workLines(card), /card-phase/);
  assert.deepEqual(lines(workLines({ ...card, unsorted: true }))[0], 'ENG-1 Five');
  assert.doesNotMatch(workLines({ ...card, unsorted: true }), />New</);
  assert.doesNotMatch(workLines(card), />New</);
});


// docs/adr/2026-11-09-1300-a-card-pause-stops-its-builder-at-its-next-stopping-point.md
test('a paused build reads "pausing · <cause>" in orange, then "paused · <cause>" in grey, its bars dimmed at the phase it stopped at, in place of the block it names', () => {
  const laneSince = ago(40);
  const builder = { kind: 'claude', phase: 'working', progress: 'Working · Writing the limiter test', words: 'Working · Writing the limiter test', at: ago(3), alive: true, stale: false };
  const card = { ...workCard, lane: 'progress', pr: null, prs: [], reviewers: [], next: null, laneSince, deps: ['w/B1'], blockedBy: [{ key: 'w/B1', ref: '#61' }], blocked: true };
  const pausing = workLines({ ...card, builder: { ...builder, pause: { cause: 'blocked', words: 'blocked by #61', paused: false } } });
  assert.match(lines(pausing).at(-1), new RegExp(`^${ui.cardTime(laneSince)} · pausing · blocked by #61 ·`));
  assert.match(pausing, /<span class="card-pausing">pausing · blocked by #61<\/span><span class="sep"> · <\/span><span class="phase-bars"/);
  assert.match(pausing, /Working · Writing the limiter test/, 'its progress line stays');
  const paused = workLines({ ...card, builder: { ...builder, held: true, alive: null, pause: { cause: 'blocked', words: 'blocked by #61', paused: true } } });
  assert.match(paused, /<span class="card-paused">paused · blocked by #61<\/span>/);
  assert.match(paused, /aria-label="Working, step 2 of 3"/);
  assert.match(workLines({ ...card, builder: { ...builder, pause: { cause: 'blocked', words: 'blocked by #61', paused: false } } }), /<span class="phase-bars"/, 'a pausing build runs on, its bars lit');
  const pausedAwake = workLines({ ...card, builder: { ...builder, pause: { cause: 'blocked', words: 'blocked by #61', paused: true } } });
  assert.match(pausedAwake, /<span class="phase-bars dim"[^>]*aria-label="Working, step 2 of 3"/, 'a paused build dims its bars at the phase it stopped at');
  const held = workLines({ ...card, blockedBy: [], ownerBlock: { until: null }, builder: { ...builder, pause: { cause: 'held', words: 'blocked', paused: true } } });
  assert.match(lines(held).at(-1), new RegExp(`^${ui.cardTime(laneSince)} · paused · blocked ·`), "the owner's block reads once");
});

// docs/adr/2026-11-12-0500-a-new-task-is-a-conversation.md
test("a discussing or backlog card's time line reads its phase in grey on either turn", () => {
  const laneSince = ago(24 * 2);
  const card = { ...workCard, lane: 'todo', pr: null, prs: [], reviewers: [], next: null, laneSince, phase: 'discussing' };
  const yours = workLines({ ...card, turn: 'owner' }, { unread: 1 });
  assert.deepEqual(lines(yours).slice(-2), [`${ui.cardTime(laneSince)} · discussing`, '1 new message']);
  assert.match(yours, /<span class="card-phase ph-quiet">discussing<\/span>/);
  assert.match(workLines({ ...card, turn: 'claude' }), /<span class="card-phase ph-quiet">discussing<\/span>/);
  for (const turn of ['owner', 'claude']) assert.match(workLines({ ...card, turn, phase: 'backlog' }), /<span class="card-phase ph-quiet">backlog<\/span>/);
});

test("a Triaging card's time line reads triaging in grey, then who filed it", () => {
  const laneSince = ago(2);
  const card = { ...workCard, lane: 'todo', pr: null, prs: [], reviewers: [], next: null, laneSince, phase: 'triaging', ask: { by: 'Nightly suite' } };
  const html = workLines(card);
  assert.ok(lines(html).includes(`${ui.cardTime(laneSince)} · triaging · From Nightly suite`), lines(html).join('\n'));
  assert.match(html, /<span class="card-phase ph-quiet">triaging<\/span>/);
});

// docs/adr/2026-11-07-0700-staging-then-ready.md
test("a staged card's time line reads staged in orange where ready reads", () => {
  const laneSince = ago(24 * 2);
  const card = { ...workCard, lane: 'todo', pr: null, prs: [], reviewers: [], next: null, laneSince, staging: true, phase: 'staging' };
  const html = workLines(card, { unread: 1 });
  assert.deepEqual(lines(html).slice(-2), [`${ui.cardTime(laneSince)} · staged`, '1 new message']);
  assert.match(html, /<span class="card-phase ph-notice">staged<\/span><\/div>/);
  assert.match(lines(workLines({ ...card, ownerBlock: { until: null } })).slice(-1)[0], /^.* · staged · blocked/);
  assert.doesNotMatch(html, /ph-success/);
});

test("a card's time reads the time only today, adds the day before today, and adds the year past 365 days", () => {
  const now = new Date(2026, 10, 2, 16, 0);
  assert.match(ui.cardTime(new Date(2026, 10, 2, 14, 49).toISOString(), now), /^2:49\sPM$/);
  assert.match(ui.cardTime(new Date(2026, 10, 1, 23, 5).toISOString(), now), /^11\/1, 11:05\sPM$/);
  assert.match(ui.cardTime(new Date(2025, 10, 3, 9, 0).toISOString(), now), /^11\/3, 9:00\sAM$/);
  assert.match(ui.cardTime(new Date(2025, 9, 31, 14, 49).toISOString(), now), /^10\/31\/2025, 2:49\sPM$/);
});

// docs/adr/2026-12-23-0345-one-build-button-carries-a-tasks-build.md
test('one Build button carries a build, web and app: Build starts it, then orange Building…, green Built or red Build opens its sheet, and the task shows no badge or link', () => {
  for (const kind of ['web', 'app']) {
    const card = { ...workCard, kind: 'work', try: { kind, script: true, changes: true } };
    const button = (change, more = {}) => ui.buildButton({ ...card, ...more, try: { ...card.try, ...change } });
    assert.equal(button({}), `<button type="button" data-build="${card.key}">Build</button>`);
    /** @type {[any, string, string][]} */
    const out = [[{ state: 'running' }, 'Building…', 'notice'], [{ state: 'ready' }, 'Built', 'ready'], [{ state: 'ready', stale: true }, 'Built', 'quiet'], [{ state: 'failed' }, 'Build', 'danger']];
    for (const [change, word, tone] of out) {
      const html = button(change);
      assert.equal(text(html), word);
      assert.match(html, new RegExp(`class="build-button tone-${tone}" data-build-open="${card.key}" aria-haspopup="dialog"`));
      assert.equal(/it-spinner/.test(html), change.state === 'running');
      assert.equal(button({ ...change, changes: false, script: false }), html, 'a build that is out keeps its button whatever its branch says');
      assert.doesNotMatch(workLines({ ...card, install: { url: 'https://m/app.apk' }, try: { ...card.try, ...change } }), /Install|Visit|Buil/);
    }
    assert.equal(button({ changes: false }), '');
    assert.equal(button({ script: false }), '');
    assert.equal(button({}, { kind: 'ask' }), '');
    assert.equal(button({ state: 'ready' }, { lane: 'done' }), '');
  }
});

test('while the board’s build file can’t be read, the button says it can’t tell, in a quiet button that neither builds nor opens a sheet', () => {
  const card = { ...workCard, kind: 'work', try: { unread: true } };
  const html = ui.buildButton(card);
  assert.equal(text(html), 'Can’t tell');
  assert.match(html, /class="build-button tone-quiet" data-build-unread aria-disabled="true"/);
  assert.doesNotMatch(html, /data-build=|data-build-open/);
  assert.equal(ui.buildButton({ ...card, lane: 'done' }), '');
});

// [A stale build rebuilds in one tap, and an untested one says so](../docs/adr/2026-12-24-0805-a-stale-build-rebuilds-in-one-tap.md)
test("the build sheet's foot has Kill, Rebuild after a failure or both on a stale build, then Visit or Install, disabled until the build is up", () => {
  const foot = (kind, change) => ui.buildFoot(ui.buildOf({ ...workCard, kind: 'work', try: { kind, script: true, changes: true, sha: 'abcdef1', ...change } }));
  /** @type {[string, string, any, string][]} */
  const kinds = [['web', 'Visit', { port: 8501 }, 'https://mac.ts.net:8501/'], ['app', 'Install', { url: 'itms-services://?a=b&url=https://m/x.plist' }, 'itms-services://?a=b&amp;url=https://m/x.plist']];
  for (const [kind, word, up, href] of kinds) {
    for (const [state, left] of [['running', 'Kill'], ['failed', 'Rebuild']]) {
      const html = foot(kind, { state, ...up });
      assert.equal(text(html), `${left} ${word}`);
      assert.match(html, new RegExp(`<button type="button" data-build-${left.toLowerCase()}>`));
      assert.match(html, new RegExp(`<button type="button" class="primary" disabled>${word}</button>`));
    }
    const ready = foot(kind, { state: 'ready', ...up });
    assert.ok(ready.includes(`<a class="button primary" href="${href}"${kind === 'web' ? ' target="_blank" rel="noopener"' : ''}>${word}</a>`), ready);
    assert.equal(text(ready), `Kill ${word}`);
    const stale = foot(kind, { state: 'ready', stale: true, ...up });
    assert.equal(text(stale), `Kill Rebuild ${word} (stale)`);
    assert.match(stale, /<button type="button" data-build-kill>Kill<\/button><button type="button" data-build-rebuild>Rebuild<\/button>/);
    assert.equal(text(foot(kind, { state: 'ready', stale: true, untested: true, ...up })), `Not tested yet. Kill Rebuild ${word} (stale)`);
    for (const [state, left] of [['running', 'Kill'], ['failed', 'Rebuild'], ['ready', 'Kill']]) {
      assert.equal(text(foot(kind, { state, untested: true, ...up })), `Not tested yet. ${left} ${word}`);
    }
    assert.ok(stale.includes(`<a class="button build-button tone-quiet" href="${href}"${kind === 'web' ? ' target="_blank" rel="noopener"' : ''}>${word} (stale)</a>`), stale);
    assert.match(foot(kind, { state: 'ready' }), /class="primary" disabled/, 'an up build with nothing to open');
  }
  assert.match(foot('app', { state: 'ready' }), /The build finished without an install link\./);
});

test('main\'s repo and commit link to GitHub when the repo is known, plain text when not', () => {
  const main = { kind: 'web', slug: 'owner/repo', branch: 'main', sha: '1234567', at: ago(2), state: 'ready', port: 8500 };
  const html = ui.mainBar(main);
  assert.match(html, /<a class="plain-link" href="https:\/\/github\.com\/owner\/repo" target="_blank" rel="noopener"><span>owner\/repo<\/span><\/a>/);
  assert.match(html, /<a class="plain-link" href="https:\/\/github\.com\/owner\/repo\/commit\/1234567" target="_blank" rel="noopener"><code>1234567<\/code><\/a>/);
  const old = ui.mainBar({ ...main, serving: { sha: '7654321', at: ago(5) } });
  assert.match(old, /commit\/7654321/);
  assert.doesNotMatch(old, /commit\/1234567/);
  const bare = ui.mainBar({ ...main, slug: '' });
  assert.doesNotMatch(bare, /github\.com/);
  assert.match(bare, /<code>1234567<\/code>/);
});

// [The base branch's build has a task's Build button and sheet](../docs/adr/2026-12-30-2240-the-base-branchs-build-has-a-tasks-button-and-sheet.md)
test('a task’s Build button is blue while its build waits its turn, and orange once it builds', () => {
  for (const kind of ['web', 'app']) {
    const button = (change) => ui.buildButton({ key: 'w/A1', kind: 'work', lane: 'progress', try: { kind, script: true, changes: true, state: 'running', ...change } });
    assert.match(button({ waits: 'next' }), /^<button type="button" class="build-button tone-normal"[^>]*>Waiting…<\/button>$/);
    assert.match(button({}), /^<button type="button" class="build-button tone-notice"[^>]*>.*Building…/);
  }
});

test('main is a slim branch bar whose one button is its build: blue while it waits, orange while it builds, red once failed, green once up', () => {
  assert.equal(ui.mainBar(null), '');
  for (const kind of ['web', 'app']) {
    const main = { kind, slug: 'owner/repo', branch: 'develop', sha: '1234567', at: ago(2), state: 'ready', url: kind === 'web' ? null : 'https://m/main.apk', port: kind === 'web' ? 8500 : null };
    assert.match(ui.mainBar(main), /tb-main.*owner\/repo.*<strong>develop<\/strong>@<a [^>]*><code>1234567<\/code><\/a> <span class="muted">2h<\/span>/);
    /** @type {[any, string, string][]} */
    const faces = [[{ state: 'running' }, 'Building…', 'notice'], [{ state: 'running', waits: 'next' }, 'Waiting…', 'normal'], [{ state: 'failed' }, 'Build', 'danger'], [{}, 'Built', 'ready']];
    for (const [change, word, tone] of faces) {
      const meta = ui.mainBar({ ...main, ...change }).split('<div class="meta">')[1];
      assert.equal(text(meta), word);
      assert.match(meta, new RegExp(`^<button type="button" class="build-button tone-${tone}" data-build-open="main" aria-haspopup="dialog">`));
    }
    assert.ok(ui.mainBar({ ...main, state: null }).endsWith('<div class="meta"></div></div>'), 'with no build to show there is no button');
  }
});

test('while main rebuilds or after its new build failed, the bar names the commit that is still up', () => {
  const main = { kind: 'web', slug: 'owner/repo', branch: 'main', sha: '58818ab', at: ago(1), state: 'running', since: ago(0.1), url: null, port: 8500, serving: { sha: '54837cd', at: ago(9) } };
  for (const state of ['running', 'failed']) assert.match(ui.mainBar({ ...main, state }), /@<a [^>]*><code>54837cd<\/code><\/a> <span class="muted">9h<\/span>/);
  assert.match(ui.mainBar({ ...main, port: null, serving: null }), /@<a [^>]*><code>58818ab<\/code><\/a>/);
});

test("the base branch's build sheet has Visit or Install, stale while an older version is up, beside Bump on the newest commit's own build and Rebuild on an older one's or a failed one", () => {
  for (const [kind, word, old, says] of /** @type {[string, string, any, string][]} */ ([
    ['web', 'Visit', { port: 8500, serving: { sha: '54837cd', at: ago(9) } }, 'Visit opens 54837cd, the version from before this build.'],
    ['app', 'Install', { url: 'https://m/main.apk' }, 'Install gets the version from before this build.'],
  ])) {
    const foot = (change) => ui.buildFoot(ui.mainBuild({ kind, branch: 'main', sha: '58818ab', since: ago(0.1), url: null, port: null, serving: null, waits: null, tap: false, newest: false, ...change }));
    const running = { state: 'running', newest: true };
    assert.equal(text(foot({ ...running, ...old })), `${says} Bump ${word} (stale)`);
    assert.equal(text(foot({ ...running, waits: 'next, after the tests of T-9', ...old })), `Next, after the tests of T-9. ${says} Bump ${word} (stale)`);
    assert.equal(text(foot({ ...running, tap: true, ...old })), `${says} ${word} (stale)`, 'the owner’s own has nothing left to bump');
    assert.equal(text(foot({ ...running, newest: false, tap: true, ...old })), `${says} Rebuild ${word} (stale)`);
    assert.equal(text(foot({ state: 'failed', ...old })), `${says} Rebuild ${word} (stale)`);
    assert.match(foot({ state: 'failed', ...old }), /<a class="button build-button tone-quiet" href=/);
    assert.equal(text(foot(running)), `Bump ${word}`);
    assert.match(foot(running), new RegExp(`<button type="button" class="primary" disabled>${word}</button>`), 'nothing is up to open');
    const up = foot({ state: 'ready', ...old, serving: null });
    assert.equal(text(up), word);
    assert.match(up, /<a class="button primary" href=/);
  }
  assert.equal(ui.mainBuild(null), null);
  assert.equal(ui.mainBuild({ kind: 'web', sha: '58818ab', state: null }), null);
});

test("a local board's Main has a refresh icon right of its timestamp that spins while a pull runs and turns red with the reason when one fails", () => {
  const main = { kind: 'web', slug: 'owner/repo', branch: 'main', sha: '1234567', at: ago(2), state: 'ready', url: null, port: 8500 };
  assert.doesNotMatch(ui.mainBar({ ...main, pull: null }), /data-main-pull/);
  const idle = ui.mainBar({ ...main, pull: { running: false, error: null } });
  assert.match(idle, /<\/code><\/a> <span class="muted">[^<]+<\/span><\/span><span class="main-pull"><button class="ghost gh-refresh" type="button" data-main-pull aria-label="Pull main now"><svg/);
  assert.doesNotMatch(idle, /role="tooltip"/);
  assert.equal(text(idle).includes('Built'), true);
  const running = ui.mainBar({ ...main, pull: { running: true, error: null } });
  assert.match(running, /class="ghost gh-refresh spinning" type="button" data-main-pull aria-label="Pulling main" aria-disabled="true"/);
  assert.equal(text(running).includes('Built'), true);
  const failed = ui.mainBar({ ...main, pull: { running: false, error: 'can’t pull: local changes' } });
  assert.match(failed, /class="ghost gh-refresh failed" type="button" data-main-pull aria-label="can’t pull: local changes"/);
  assert.match(failed, /<span class="main-pull-why" role="tooltip">can’t pull: local changes<\/span>/);
  assert.match(ui.mainBar({ ...main, pull: { running: false, error: 'x' } }, { open: true }), /class="main-pull-why open"/);
});

test("a card's ETA line gives the time, with the day when not today", () => {
  const now = new Date(2026, 9, 23, 9, 0);
  assert.equal(ui.etaLine(new Date(2026, 9, 23, 16, 30).toISOString(), now), 'ETA about 4:30 pm');
  assert.match(ui.etaLine(new Date(2026, 9, 24, 9, 5).toISOString(), now), /^ETA about Oct 24, 9:05 am$/);
  const busy = { ...workCard, builder: { progress: 'Running benchmarks', words: 'Running benchmarks', at: null }, eta: new Date(NOW + 3600000).toISOString() };
  assert.match(lines(workLines(busy))[1], /^Running benchmarks$/);
  assert.match(lines(workLines(busy))[2], /^ETA about /);
  assert.equal(lines(workLines({ ...busy, builder: null })).some((l) => l.startsWith('ETA')), false);
});

test('a thread counts as unread only the messages from others since this browser last opened it', () => {
  const at = ['2026-10-23T09:00:00Z', '2026-10-23T10:00:00Z', '2026-10-23T11:00:00Z'];
  assert.equal(ui.unreadCount(at, null), 0);
  assert.equal(ui.unreadCount(at, '2026-10-23T09:30:00Z'), 2);
  assert.equal(ui.unreadCount(at, '2026-10-23T11:00:00Z'), 0);
});

// [A status line shows its full text](../docs/adr/2026-12-22-1828-a-status-line-shows-its-full-text.md)
test('a long status line draws its whole text, with no clamp, no toggle and no fold', () => {
  const long = `Skipped Codex's PR comment: ${'a long review summary that runs on '.repeat(90)}END`;
  for (const kind of ['hub', 'status']) {
    const html = ui.threadMessages([{ ts: ago(1), who: 'claude', kind, text: long }]);
    assert.match(html, /^<div class="msg status-line [^"]+"><span class="mark"/);
    assert.doesNotMatch(html, /clamp|<details|<button/);
    assert.ok(text(html).includes(long), 'its words draw whole');
  }
});

test('a "Resumed" line stored cut, its whole text in its detail, draws whole with no fold', () => {
  const said = `Its land failed: ${'three tests of the land '.repeat(100)}END`;
  const html = ui.threadMessages(threadOf('w/A1', { lines: [{ ts: ago(1), who: 'claude', kind: 'hub', line: 'builder-rerun', text: 'Resumed: Its land failed: three…', detail: said }] }));
  assert.ok(text(html).includes(`Resumed: ${said}`));
  assert.doesNotMatch(html, /<details|…/);
});

test('a message edited before thread edits went says so beside its author, as a moved one does', () => {
  const html = ui.threadMessages([{ ts: ago(1), who: 'love', via: 'site', kind: 'item-message', text: 'Fix it well', edited: true, eventId: 'e1', reply: null, state: 'waiting' }]);
  assert.match(text(html), /^You Fix it well \S.* · Edited · waiting… \(1h\)$/);
  const moved = ui.threadMessages([{ ts: ago(1), who: 'love', via: 'ask', kind: 'ask', text: 'Swipe the gallery', moved: true, eventId: 'a1', reply: null, state: 'answered' }]);
  assert.match(text(moved), /^You Swipe the gallery \S.* · Moved$/);
});

test('a builder status line, and an agent starting or finishing, reads as one line with its time and no author or actions, a running agent with its ETA', () => {
  const html = ui.threadMessages([{ ts: ago(1), who: 'claude', kind: 'status', text: 'Codex: <b>Running</b> tests' }]);
  assert.match(html, /class="msg status-line builder-status">/);
  assert.match(text(html), /^Codex: <b>Running<\/b> tests · \S/);
  assert.doesNotMatch(html, /class="who"|data-withdraw|data-edit/);
  const agents = ui.threadMessages([
    { ts: ago(1), who: 'claude', kind: 'agent', text: 'Codex started', finished: false, eta: new Date(NOW + 3600000).toISOString() },
    { ts: ago(0.8), who: 'claude', kind: 'agent', text: 'Opus builder started', finished: false, eta: null },
    { ts: ago(0.5), who: 'claude', kind: 'agent', text: 'Opus builder <b>finished</b>', finished: true, eta: null },
  ]);
  const dot = '<span class="mark" aria-hidden="true"><span class="it it-current"><span class="it-i it-dot" aria-hidden="true"><\\/span><\\/span><\\/span>';
  assert.match(agents, new RegExp(`^<div class="msg status-line agent started">${dot}Codex started`));
  assert.match(agents, new RegExp(`<div class="msg status-line agent started">${dot}Opus builder started`));
  assert.match(agents, new RegExp(`<div class="msg status-line agent finished">${dot}Opus builder &lt;b&gt;finished`));
  assert.match(text(agents), /^Codex started · \S.* · ETA about .+ Opus builder started · [^·]+ Opus builder <b>finished<\/b> · [^·]+$/);
  assert.doesNotMatch(agents, /class="who"|data-withdraw|data-edit/);
  const planner = ui.threadMessages([
    { ts: ago(1), who: 'claude', kind: 'agent', text: 'Claude Sonnet prototype started', finished: false, eta: null, planner: true },
    { ts: ago(0.8), who: 'claude', kind: 'status', text: 'Reading: the notes', planner: true },
  ]);
  assert.match(planner, /<div class="msg status-line agent started planner"><span class="mark" aria-hidden="true"><span class="it it-current"><span class="it-i it-dot" aria-hidden="true"><\/span><\/span><\/span>Claude Sonnet prototype started/);
  assert.match(planner, /<div class="msg status-line builder-status planner"><span class="mark" aria-hidden="true"><span class="it it-current"><span class="it-i it-pulse" aria-hidden="true"><\/span><\/span><\/span>Reading: the notes/);
  // A bare Grill or Prototype tap, and a New task sent with Start, are a muted request entry, not a message from the
  // owner, led by its icon in the same box as the dots; a Full person's names them
  // (docs/adr/2026-11-06-0021-a-button-without-a-text-box-posts-a-keyed-status-line.md). A request's event line reads
  // waiting… after its time until a session picks it up; the board's own Start line has no state
  // (docs/adr/2026-11-14-0530-every-reply-box-tap-shows-its-line-at-once-and-retries-in-place.md).
  const requests = ui.threadMessages([
    { ts: ago(2), who: 'love', via: 'site', kind: 'grill-more', request: true, text: 'Grill requested', eventId: 'g1', state: 'waiting', files: [] },
    { ts: ago(1), who: 'love', via: 'site', kind: 'prototype-request', request: true, text: 'Prototype requested', eventId: 'p1', state: 'waiting', files: [] },
    { ts: ago(3), who: 'claude', kind: 'command', command: 'staged', request: true, mark: 'Marked as staged', text: 'Marked as staged', tone: 'orange', by: 'Dana Reyes' },
  ]);
  assert.match(requests, new RegExp(`<div class="msg status-line request"><span class="mark" aria-hidden="true">${ui.MARK_ICONS['Grill requested']}</span>Grill requested <span class="muted">· [^<]+ · <span [^>]+><span class="it it-current"><span class="it-i it-pulse" aria-hidden="true"></span></span>waiting… \\(2h\\)</span></span></div><div class="msg status-line request"><span class="mark" aria-hidden="true">${ui.MARK_ICONS['Prototype requested'].replace(/[.*+?()[\]]/g, '\\$&')}</span>Prototype requested <span class="muted">`));
  assert.ok(requests.includes(`<div class="msg status-line request tone-orange"><span class="mark" aria-hidden="true">${ui.MARK_ICONS['Marked as staged']}</span>Marked as staged <span class="muted">· Dana Reyes · `));
  assert.doesNotMatch(requests, /class="who"|data-event/);
  assert.match(requests, /Marked as staged <span class="muted">· Dana Reyes · [^<]+<\/span><\/div>/);
});

// docs/adr/2026-11-04-2130-a-button-tap-is-a-status-line-or-a-message-footer.md
test("a request with text, a question's prototype request and an answer are the owner's message with the tap's status in the footer, waiting… to its right until Claude picks it up; a folded submit of answers carries one footer", () => {
  const msg = (extra) => ({ ts: ago(1), who: 'love', via: 'site', kind: 'prototype-request', text: 'Phone width first', eventId: 'p1', state: 'waiting', files: [], status: 'Prototype requested', ...extra });
  // The footer after its time, each · as |.
  const foot = (html) => /<div class="reply muted small msg-foot"><span>[^<]+<\/span>(.*?)<\/div>/s.exec(html)?.[1].replaceAll('<span>·</span>', '|');
  const status = (words) => `<span class="foot-status"><span class="mark" aria-hidden="true">${ui.MARK_ICONS[words]}</span>${words}</span>`;
  const waiting = `|${waitingSince(ago(1))}`;
  assert.equal(foot(ui.threadMessages([msg()])), `|${status('Prototype requested')}${waiting}`);
  assert.match(ui.threadMessages([msg()]), /<div class="body md"><p>Phone width first<\/p><\/div>/);
  assert.equal(foot(ui.threadMessages([msg({ state: 'answered' })])), `|${status('Prototype requested')}`);
  assert.match(foot(ui.threadMessages([msg({ state: 'working' })])), /^\|<span class="foot-status">.*Prototype requested<\/span>\|<span class="thinking">/);
  assert.equal(foot(ui.threadMessages([msg({ kind: 'grill-more', status: 'Grill requested' })])), `|${status('Grill requested')}${waiting}`);
  const answer = (id, ts) => ({ ts, who: 'love', via: 'questions', kind: 'owner-answer', text: `${id}?\n→ A`, eventId: id, state: 'waiting', files: [], status: 'answers submitted' });
  const submit = { ...answer('a1', ago(1)), text: 'a1?\n→ A\n\na2?\n→ B', answers: [{ eventId: 'a1', state: 'waiting', text: 'a1?\n→ A' }, { eventId: 'a2', state: 'waiting', text: 'a2?\n→ B' }] };
  const folded = ui.threadMessages([submit]);
  assert.equal(folded.match(/class="msg love"/g).length, 1);
  assert.equal(folded.match(/answers submitted/g).length, 1);
  assert.match(folded, /<p>a1\?<br>→ A<\/p>\n<p>a2\?<br>→ B<\/p>/);
  assert.equal(foot(folded), `|${status('answers submitted')}${waiting}`);
  // Answers that were submitted apart each draw their own footer.
  assert.equal(ui.threadMessages([answer('a1', ago(2)), answer('a2', ago(1))]).match(/answers submitted/g).length, 2);
  // A member's reply draws under the message, quoting its own answer.
  const replied = ui.threadMessages([{ ...submit, answers: [submit.answers[0], { ...submit.answers[1], state: 'replied', reply: { html: 'Done B', at: ago(0) } }] }]);
  assert.match(replied, /<blockquote class="quote">a2\?\n→ B<\/blockquote>/);
  assert.doesNotMatch(replied, /<blockquote class="quote">a1/);
  // docs/adr/2026-12-04-2000-every-answer-submission-waits-on-the-orchestrators-reply-under-it.md: a reply to the first
  // answer is the submission's, drawn under it with no quote, also once other lines came between, or quoting the whole
  // submission while it still draws last, apart from that reply.
  const whole = { ...submit, answers: [{ ...submit.answers[0], state: 'replied', reply: { md: 'Both, then.', at: ago(0) } }, submit.answers[1]] };
  const later = { ts: ago(0.5), who: 'claude', text: 'On it.', html: null };
  assert.doesNotMatch(ui.threadMessages([{ ...whole, state: 'replied' }, later]), /<blockquote class="quote">/);
  const between = ui.threadMessages([whole, later]);
  assert.match(between, /<blockquote class="quote">a1\?\n→ A\n\na2\?\n→ B<\/blockquote>/);
  // An owner message with no tap behind it keeps its plain footer.
  assert.equal(foot(ui.threadMessages([msg({ kind: 'item-message', status: undefined })])), waiting);
});

// docs/adr/2026-11-13-0130-a-questions-added-line-is-stored-and-stays-in-the-thread.md
test("a Questions added line keeps its words, orange while its batch has an open question and gray (not blue) once none has, with a plain question mark, linking to its first and opening the questions sheet from it", () => {
  const added = (open) => ({ ts: '2026-11-04T12:00:00Z', who: 'claude', kind: 'hub', line: 'questions-added', mark: 'questions', fault: false, ...(open ? { tone: 'orange' } : {}), text: '2 questions added', link: 'questions.html#q1', questions: ['q1', 'q2'], open });
  const lead = `<span class="mark" aria-hidden="true">${ui.MARK_ICONS.questions}</span><button type="button" class="link-text" data-questions="q1">2 questions added</button>`;
  assert.match(ui.threadMessages([added(true)]), new RegExp(`^<div class="msg status-line request hub tone-orange">${lead}`));
  assert.match(ui.threadMessages([added(false)]), new RegExp(`^<div class="msg status-line request hub">${lead}`));
  assert.ok(!('newQuestionsLine' in ui));
  assert.match(ui.MARK_ICONS.questions, /class="it-i it-question"/);
  assert.doesNotMatch(ui.MARK_ICONS.questions, /<circle/);
});

// The drawing test above hands the page a line as threadOf gives it; this one takes it from threadOf, from the line as stored.
test("a stored Questions added line, as threadOf gives it, draws the button that opens the questions sheet from its first question, with no link to the questions page", () => {
  const stored = { ts: '2026-11-04T12:00:00Z', who: 'claude', kind: 'hub', line: 'questions-added', text: '2 questions added', link: 'questions.html#q1', questions: ['q1', 'q2'] };
  const items = ['q1', 'q2'].map((id) => ({ id, topic: 'item:w/A1', question: `${id}?`, asked_at: stored.ts }));
  const html = ui.threadMessages(threadOf('w/A1', { lines: [stored], owner: { items } }));
  assert.match(html, /<button type="button" class="link-text" data-questions="q1">2 questions added<\/button>/);
  assert.doesNotMatch(html, /<a href="questions\.html/);
});

// docs/adr/2026-12-07-1557-a-run-is-one-line-and-its-notes-open-in-the-reader-sheet.md
test("one agent run is one row, \"<agent> · <state> · notes · <time>\", last while it runs, its newest line's time, its lines drawn only in its notes; an orchestrator or owner message is never a run's", () => {
  const ln = (n, extra = {}) => ({ ts: ago(10 - n), who: 'claude', kind: 'status', text: `Step ${n}`, ...extra });
  const run = (name, running, planner) => ({ agent: `Claude ${name}`, run: name, ...(planner ? { planner: true } : {}), running });
  const agentLine = (n, finished, r) => ({ ts: ago(10 - n), who: 'claude', kind: 'agent', text: `${r.agent} ${finished ? 'finished' : 'started'}`, finished, ...r });
  const live = run('main', true);
  const html = ui.threadMessages([ln(0), agentLine(1, false, live), ln(2, live), { ts: ago(7.5), who: 'claude', text: 'Between' }, ln(3, live), { ts: ago(6), who: 'love', text: 'Owner says' }]);
  assert.doesNotMatch(html, /<details/);
  assert.match(html, /<div class="msg status-line run-row running"><span class="mark" aria-hidden="true"><span class="it it-current"><span class="it-i it-pulse"/);
  assert.match(text(html), new RegExp(`^Step 0 · \\S+ [ap]m Orchestrator Between .*Owner says .*Claude main · working \\(9h\\) · notes · ${ui.time(ago(7))}$`));
  assert.doesNotMatch(text(html), /Step 2|Step 3|Claude main started/, "the run's lines are not in the thread");
  assert.match(ui.threadMessages([ln(0)]), /it-pulse/, 'a lone status line keeps its dot');
  const p = run('grill', false, true);
  const done = ui.threadMessages([agentLine(1, false, p), ln(2, p), ln(3, p), agentLine(4, true, p)]);
  assert.match(done, /<div class="msg status-line run-row finished planner">/);
  assert.doesNotMatch(done, /it-pulse/, 'a finished run is still');
  assert.equal(text(done), `Claude grill · finished · notes · ${ui.time(ago(6))}`);
  assert.equal(text(ui.runLines([agentLine(1, false, p), ln(2, p)], {})), `Claude grill started · ${ui.time(ago(9))} Step 2 · ${ui.time(ago(8))}`, 'its lines, as its notes draw them');
  assert.doesNotMatch(ui.runLines([ln(2, p)], {}), /it-pulse/, 'a line in the notes leaves its dot out');
});
test("a builder's judgment calls show collapsed under its lines, with their posted time, saying whether the session verified them, and count as no message", () => {
  const open = { ts: ago(1), who: 'claude', kind: 'calls', text: 'Claude Opus builder', calls: ['Kept <the> old name', 'Question: every agent?'], verified: null };
  const html = ui.threadMessages([open]);
  assert.match(html, /^<details class="msg status-line calls"><summary><span class="mark" aria-hidden="true">/);
  assert.ok(html.includes(ui.MARK_ICONS['judgment calls']));
  assert.doesNotMatch(html, /<details[^>]* open/);
  assert.match(text(html), /^Claude Opus builder's judgment calls · 2 · \S.* · not verified yet Kept <the> old name Question: every agent\?$/);
  assert.match(text(ui.threadMessages([{ ...open, state: 'waiting' }])), /· 2 · \S.* · waiting… \(1h\) Kept/);
  const picked = ui.threadMessages([{ ...open, state: 'working', since: new Date(NOW - 3 * 60000).toISOString() }]);
  assert.match(picked, /<span class="thinking" data-since="[^"]+" data-word="thinking…"><span class="it it-current">/);
  assert.match(text(picked), /· thinking… \(3m\) Kept/);
  assert.doesNotMatch(text(picked), /not verified yet|verifying/);
  const checked = text(ui.threadMessages([{ ...open, verified: { at: ago(0.5), note: 'Match the notes.' } }]));
  assert.match(checked, /· 2 · \S.* · verified .+ Kept <the> old name Question: every agent\? Verified: Match the notes\.$/);
  const msgs = [{ ts: ago(3), who: 'claude', text: 'One' }, { ts: ago(2), who: 'claude', text: 'Two' }, { ts: ago(1.5), who: 'claude', text: 'Three' }, open];
  assert.doesNotMatch(ui.threadMessages(msgs, {},{ seenAt: ago(9), more: 0 }), /thread-more/);
});

// docs/adr/2026-11-16-0830-a-builder-hands-back-with-a-summary-message.md
test("a builder's summary reads Builder in a grey message, the orchestrator's Orchestrator, and a teammate's Slack reply and any other voice share the grey", () => {
  const summary = ui.threadMessages([{ ts: ago(1), who: 'builder', kind: 'builder-summary', text: 'Added the footer.' }]);
  assert.match(summary, /^<div class="msg builder">\s*<div class="who">Builder<\/div>/);
  assert.ok(text(summary).includes('Added the footer.'));
  assert.match(ui.threadMessages([{ ts: ago(1), who: 'claude', text: 'Hi' }]), /^<div class="msg claude">\s*<div class="who">Orchestrator<\/div>/);
  const css = boardCss;
  assert.match(css, /\.msg\.slack, \.msg\.linear, \.msg\.builder, \.msg\.reviewer, \.msg\.other \{ background: var\(--chip\); \}/);
});

test("an open card's thread shows its newest 3 messages with the lines between them, from its oldest unread one when more are unread, and Show more saying how many messages it hides", () => {
  const at = (n) => `2020-01-01T10:${String(n).padStart(2, '0')}:00.000Z`;
  const msgs = [
    { ts: at(0), who: 'claude', text: 'One' },
    { ts: at(1), who: 'claude', kind: 'status', text: 'Plan written' },
    { ts: at(2), who: 'love', kind: 'item-message', text: 'Two?', eventId: 'e1', state: 'replied', reply: { html: 'Two.', at: at(3) } },
    { ts: at(4), who: 'claude', kind: 'agent', text: 'Opus builder started', finished: false, eta: null },
    { ts: at(5), who: 'Sam', via: 'slack', text: 'Three' },
    { ts: at(6), who: 'claude', text: 'Four' },
    { ts: at(7), who: 'claude', kind: 'status', text: 'Opened #1' },
    { ts: at(8), who: 'claude', text: 'Five' },
    { ts: at(9), who: 'claude', kind: 'agent', text: 'Opus builder finished', finished: true, eta: null },
    { ts: at(10), who: 'claude', text: 'Six' },
    { ts: at(11), who: 'claude', kind: 'status', text: 'CI green' },
  ];
  const WORDS = ['One', 'Plan written', 'Two.', 'Two?', 'Opus builder started', 'Three', 'Four', 'Opened #1', 'Five', 'Opus builder finished', 'Six', 'CI green'];
  const shown = (html) => html.split(/(?=<div class="msg )/).filter((h) => h.startsWith('<div class="msg ')).map((h) => WORDS.find((w) => h.includes(`>${w}`)));
  const more = (html) => (/^<button type="button" class="thread-more" data-thread-more>/.test(html) ? text(html.slice(0, html.indexOf('</button>'))) : null);
  const read = { seenAt: at(59), more: 0 };

  const newest = ui.threadMessages(msgs, {},read);
  assert.deepEqual(shown(newest), ['Four', 'Opened #1', 'Five', 'Opus builder finished', 'Six', 'CI green']);
  assert.equal(more(newest), 'Show more · 4 previous messages');
  const once = ui.threadMessages(msgs, {},{ ...read, more: 1 });
  assert.deepEqual(shown(once), ['Two?', 'Two.', 'Opus builder started', 'Three', 'Four', 'Opened #1', 'Five', 'Opus builder finished', 'Six', 'CI green']);
  const all = ui.threadMessages(msgs, {},{ ...read, more: 2 });
  assert.deepEqual([more(once), more(all), shown(all).length], ['Show more · 1 previous message', null, 12]);

  const unread = ui.threadMessages(msgs, {},{ seenAt: at(2), more: 0 });
  assert.deepEqual(shown(unread), ['Two.', 'Opus builder started', 'Three', 'Four', 'Opened #1', 'Five', 'Opus builder finished', 'Six', 'CI green']);
  assert.match(unread, /<blockquote class="quote">Two\?<\/blockquote>/);
  assert.equal(more(unread), 'Show more · 2 previous messages');

  const slack = ui.threadMessages(msgs, {},{ seenAt: at(4), more: 0 });
  assert.deepEqual(shown(slack), ['Four', 'Opened #1', 'Five', 'Opus builder finished', 'Six', 'CI green']);

  const waiting = ui.threadMessages(msgs.map((m) => (m.eventId ? { ...m, state: 'waiting', reply: null } : m)), {},read);
  assert.deepEqual(shown(waiting), ['Five', 'Opus builder finished', 'Six', 'CI green', 'Two?']);
  assert.equal(more(waiting), 'Show more · 3 previous messages');
});

test("a message leaving the thread keeps the window's top edge, so no older message comes out from behind Show more", () => {
  const at = (n) => `2020-01-01T10:${String(n).padStart(2, '0')}:00.000Z`;
  const msgs = ['One', 'Two', 'Three', 'Four', 'Five', 'Six'].map((text, i) => ({ ts: at(i), who: 'claude', text }));
  msgs[5] = { ts: at(5), who: 'love', kind: 'item-message', text: 'Six', eventId: 'e6', state: 'waiting', reply: null };
  const words = (html) => [...html.matchAll(/>(One|Two|Three|Four|Five|Six)</g)].map((m) => m[1]);
  const more = (html) => html.match(/· (\d+) previous/)?.[1] ?? null;
  const read = { seenAt: at(59), more: 0, upto: at(5) };
  const first = ui.threadMessages(msgs, {},read);
  assert.deepEqual([words(first), more(first)], [['Four', 'Five', 'Six'], '3']);
  const from = ui.threadFrom(msgs, read);
  assert.equal(from, at(3));
  const after = ui.threadMessages(msgs.slice(0, 5), {},{ ...read, from });
  assert.deepEqual([words(after), more(after)], [['Four', 'Five'], '3']);
  const tapped = ui.threadMessages(msgs.slice(0, 5), {},{ ...read, from, more: 1 });
  assert.deepEqual([words(tapped), more(tapped)], [['One', 'Two', 'Three', 'Four', 'Five'], null]);
});

test("only Claude's and GitHub's messages are unread: the owner's answers after an unread reply fold under Show more past 10 lines, and each answer submitted apart waits on Claude under itself", () => {
  const at = (n) => `2020-01-01T10:${String(n).padStart(2, '0')}:00.000Z`;
  const answer = (n) => ({ ts: at(n), who: 'love', via: 'questions', kind: 'owner-answer', text: `Q${n}?\n→ A${n}`, eventId: `o${n}`, reply: null, state: 'waiting' });
  const grill = { ts: at(0), who: 'love', via: 'site', kind: 'grill-more', text: 'Grill', eventId: 'g1', state: 'replied', reply: { html: 'Questions up.', at: at(1) } };
  const answers = Array.from({ length: 12 }, (_, i) => answer(10 + i));
  const bodies = (html) => [...html.matchAll(/<div class="body md"><p>([^<]*)/g)].map((m) => m[1]);
  const waits = (html) => html.split(/(?=<div class="msg )/).filter((h) => h.includes('waiting…')).map((h) => /Q\d+/.exec(h)[0]);

  const read = ui.threadMessages([grill, ...answers], {},{ seenAt: at(59), more: 0 });
  assert.deepEqual(bodies(read), ['Q19?', 'Q20?', 'Q21?']);
  assert.deepEqual(waits(read), ['Q19', 'Q20', 'Q21']);
  const unread = ui.threadMessages([grill, ...answers], {},{ seenAt: at(0), more: 0 });
  assert.deepEqual(bodies(unread), answers.slice(2).map((a) => a.text.replace(/\n.*/, '')));
  assert.deepEqual(waits(unread), answers.slice(2).map((a) => /Q\d+/.exec(a.text)[0]));
  const all = ui.threadMessages([grill, ...answers], {},null);
  assert.deepEqual(waits(all), answers.map((a) => /Q\d+/.exec(a.text)[0]));

  const split = ui.threadMessages([answer(10), answer(11), { ts: at(12), who: 'claude', text: 'On it' }, answer(13), { ts: at(14), who: 'claude', kind: 'status', text: 'Testing' }, answer(15)], {},null);
  assert.deepEqual(waits(split), ['Q10', 'Q11', 'Q13', 'Q15']);
  const acted = ui.threadMessages([answer(10), { ...answer(11), state: 'answered' }], {},null);
  assert.deepEqual(waits(acted), ['Q10']);
});

test("an ask's link line opens the work it became, and a thread line opens a linked card on the board", () => {
  const became = ui.linkContext([{ key: 'site/S21', id: 'S21', ref: 'INT-21', file: 'site', lane: 'progress' }], 'ask:e0');
  assert.match(ui.threadMessages([{ ts: ago(1), who: 'claude', kind: 'ask-link', words: 'Became', text: 'Became INT-21', card: 'site/S21', link: '#selectedCard=site%2FS21' }], became), /Became <a href="#selectedCard=site%2FS21">INT-21<span class="status link-lane progress"><\/span><\/a>/);
  const html = ui.threadMessages([{ ts: ago(1), who: 'claude', text: 'Asked to keep it', link: '#selectedCard=ask:e1' }]);
  assert.match(html, /<a href="#selectedCard=ask:e1">Open the task →<\/a>/);
  assert.doesNotMatch(html, /target="_blank"/);
  const moved = ui.threadMessages([{ ts: ago(1), who: 'claude', text: 'Moved to Audit', link: '/audit/#selectedCard=ask%3Ab1' }]);
  assert.match(moved, /<a href="\/audit\/#selectedCard=ask%3Ab1">Open the task →<\/a>/);
  // A handed ask's source is its thread's Handed from line (blue, as created), so its message carries only the note.
  const arrived = ui.threadMessages([
    { ts: ago(2), who: 'claude', kind: 'hub', line: 'handed-from', mark: 'ask-link', tone: 'blue', text: 'Handed from /orch · A1', link: '/orch/#selectedCard=w%2FA1' },
    { ts: ago(1), who: 'love', via: 'ask', kind: 'ask', text: 'Fix the header', note: 'Yours now', from: { words: '/orch · A1', link: '/orch/#selectedCard=w%2FA1' }, eventId: 'b1', reply: null, state: 'waiting' },
  ]);
  assert.match(arrived, /class="msg status-line request hub tone-blue"><span[^]*<a href="\/orch\/#selectedCard=w%2FA1">Handed from \/orch · A1<\/a>/);
  assert.match(arrived, /<blockquote class="quote">Yours now<\/blockquote>/);
  assert.doesNotMatch(text(arrived), /Moved from/);
  const handedAsk = ui.threadMessages([{ ts: ago(1), who: 'claude', via: 'ask', kind: 'ask', asked: true, by: "/orch's orchestrator", text: 'Fix **the** header', eventId: 'b1', reply: null, state: 'waiting' }]);
  assert.match(handedAsk, /class="who">\/orch(?:'|&#39;)s orchestrator<\/div>/);
  assert.match(handedAsk, /<strong>the<\/strong>/);
});

test("a thread's links to this hub's pages open in place, and only other origins open a new window", () => {
  context.location = { origin: 'https://mac.tail.ts.net', href: 'https://mac.tail.ts.net/orch/' };
  try {
    const html = ui.threadMessages([
      { ts: ago(2), who: 'claude', text: 'Prototypes: https://mac.tail.ts.net/orch/prototype-x.html?q=q1 and https://elsewhere.example/x', link: 'prototype-x.html?q=q1' },
      { ts: ago(1), who: 'claude', text: 'Mirror', link: 'https://mac.tail.ts.net/orch/prototype-y.html' },
      { ts: ago(1), who: 'claude', text: 'Elsewhere', link: 'https://elsewhere.example/y' },
    ]);
    assert.deepEqual(anchors(html), [
      ['https://mac.tail.ts.net/orch/prototype-x.html?q=q1', 'https://mac.tail.ts.net/orch/prototype-x.html?q=q1', false],
      ['https://elsewhere.example/x', 'https://elsewhere.example/x', true],
      ['prototype-x.html?q=q1', 'prototype-x.html?q=q1', false],
      ['https://mac.tail.ts.net/orch/prototype-y.html', 'https://mac.tail.ts.net/orch/prototype-y.html', false],
      ['https://elsewhere.example/y', 'https://elsewhere.example/y', true],
    ]);
  } finally { context.location = { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }; }
});

test('a plan renders headings, lists, emphasis, code and links, escapes raw HTML, and wraps each table in its own scroll box', () => {
  const html = ui.markdown([
    '# Plan <b>x</b>', '', 'Some **bold** and `a <tag>` with [a link](https://x.test/a?b=1&c=2) and [bad](javascript:alert(1)).', 'Same paragraph.',
    '', '- one', '  - two', '- three', '', '1. first', '2. second', '',
    '| id | Scope |', '|---|---|', `| I1 | ${'long '.repeat(20)}|`, '| I2 | a \\| b |', '', '```', '<script>', '```',
  ].join('\n'));
  assert.match(html, /<h1>Plan &lt;b&gt;x&lt;\/b&gt;<\/h1>/);
  assert.match(html, /<p>Some <strong>bold<\/strong> and <code>a &lt;tag&gt;<\/code> with <a href="https:\/\/x.test\/a\?b=1&amp;c=2" target="_blank" rel="noopener">a link<\/a> and \[bad\]\(javascript:alert\(1\)\)\. Same paragraph\.<\/p>/);
  assert.match(html, /<ul><li>one<\/li><li class="nested">two<\/li><li>three<\/li><\/ul>/);
  assert.match(html, /<ol><li>first<\/li><li>second<\/li><\/ol>/);
  assert.match(html, /<div class="md-table"><table><thead><tr><th>id<\/th><th>Scope<\/th><\/tr><\/thead><tbody><tr><td>I1<\/td><td class="wide">/);
  assert.match(html, /<td>a \| b<\/td>/);
  assert.match(html, /<pre><code>&lt;script&gt;<\/code><\/pre>/);
  assert.match(html, /<div class="code-block"><button type="button" class="copy-code" data-copy-code>Copy<\/button><pre>/);
  assert.doesNotMatch(html, /<script|<b>/);
});

test("a markdown link to a page on this hub, a visual, a prototype round, a log or notes, opens in place for the shell's sheet, and another origin's in a new tab", () => {
  const html = ui.markdown('[v](visuals/A1/flow.html) [p](prototype-x.html?q=q1) [l](log.html?file=a.log) [n](notes.html?item=w%2FA1) [abs](/shop/visuals/A1/flow.html) [ext](https://x.test/a)');
  assert.deepEqual(anchors(html).map((a) => [a[0], a[2]]), [
    ['visuals/A1/flow.html', false], ['prototype-x.html?q=q1', false], ['log.html?file=a.log', false],
    ['notes.html?item=w%2FA1', false], ['/shop/visuals/A1/flow.html', false], ['https://x.test/a', true],
  ]);
});

const shown = (html) => html.replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt|quot|#39);/g, (e) => ENTITIES[e]);
const anchors = (html) => [...html.matchAll(/<a href="([^"]*)"([^>]*)>([\s\S]*?)<\/a>/g)].map((m) => [m[1], text(m[3]), /target="_blank" rel="noopener"/.test(m[2])]);
const boardItems = [
  { key: 'site/S54', file: 'site', kind: 'work', ref: 'INT-54', internal: true, repo: null },
  { key: 'site/INT-56', file: 'site', kind: 'work', ref: 'INT-56', internal: true, repo: null },
  { key: 'att/A1', file: 'att', kind: 'work', ref: 'A1', internal: false, ticket: { id: 'ENG-2310', url: 'https://linear.app/acme/issue/ENG-2310', source: 'linear' }, repo: 'acme/app' },
  { key: 'att/A2', file: 'att', kind: 'work', ref: 'A2', internal: false, repo: 'acme/app' },
  { key: 'att/ENG-2467', file: 'att', kind: 'work', ref: 'ENG-2467', internal: false, ticket: { id: 'ENG-2467', url: 'https://linear.app/acme/issue/ENG-2467', source: 'linear' }, repo: 'acme/app' },
  { key: 'elig/A1', file: 'elig', kind: 'work', ref: 'A1', internal: false, ticket: { id: 'OPS-7', url: 'https://linear.app/acme/issue/OPS-7', source: 'linear' }, repo: 'o/r' },
  { key: 'ask:e9', kind: 'ask', ref: 'Ask', internal: false, repo: null },
];
const refLine = 'INT-54 shipped, INT-99 did not. ENG-2310, OPS-7 and ENG-2467 next, then A1. See acme/app#3116, app#3050, foo#4 and #2988, not #ffffff, #000000 or UTF-8. https://github.com/o/r/pull/1#issuecomment-2 and (https://x.test/a_(b)).';

test('a thread line links each ref the board knows to its card, Linear ids and PRs to their pages, and bare URLs, leaving the text as written', () => {
  const html = ui.threadMessages([{ ts: ago(1), who: 'claude', text: refLine }], ui.linkContext(boardItems, 'att/A1'));
  assert.deepEqual(anchors(html), [
    ['#selectedCard=site%2FS54', 'INT-54', false],
    ['https://linear.app/acme/issue/ENG-2310', 'ENG-2310', true],
    ['https://linear.app/acme/issue/OPS-7', 'OPS-7', true],
    ['#selectedCard=att%2FENG-2467', 'ENG-2467', false],
    ['#selectedCard=att%2FA1', 'A1', false],
    ['https://github.com/acme/app/pull/3116', 'acme/app#3116', true],
    ['https://github.com/acme/app/pull/3050', 'app#3050', true],
    ['https://github.com/acme/app/pull/2988', '#2988', true],
    ['https://github.com/o/r/pull/1#issuecomment-2', 'https://github.com/o/r/pull/1#issuecomment-2', true],
    ['https://x.test/a_(b)', 'https://x.test/a_(b)', true],
  ]);
  assert.ok(shown(html).includes(refLine));
});

test("a Linear id links in its board's own workspace, and a board without a workspace shows it unlinked", () => {
  const line = [{ ts: ago(1), who: 'claude', text: 'ENG-2310 and ENG-12 next' }];
  const items = (url) => [{ key: 'w/A1', file: 'w', kind: 'work', ref: 'A1', internal: false, ticket: { id: 'ENG-2310', url, source: 'linear' }, repo: null }];
  assert.deepEqual(anchors(ui.threadMessages(line, ui.linkContext(items('https://linear.app/other-co/issue/ENG-2310'), 'w/A1'))), [
    ['https://linear.app/other-co/issue/ENG-2310', 'ENG-2310', true], ['https://linear.app/other-co/issue/ENG-12', 'ENG-12', true],
  ]);
  const bare = ui.threadMessages(line, ui.linkContext(items(null), 'w/A1'));
  assert.deepEqual(anchors(bare), []);
  assert.ok(shown(bare).includes('ENG-2310 and ENG-12 next'));
});

test("a bare #n opens the card it is the ticket of from any thread, else links only in a thread whose item has a repo, and an item file's short id links only from that file's cards", () => {
  const line = [{ ts: ago(1), who: 'claude', text: 'A1 and A2 wait on #2988' }];
  assert.deepEqual(anchors(ui.threadMessages(line, ui.linkContext(boardItems, 'elig/A1'))), [
    ['#selectedCard=elig%2FA1', 'A1', false], ['https://github.com/o/r/pull/2988', '#2988', true],
  ]);
  assert.deepEqual(anchors(ui.threadMessages(line, ui.linkContext(boardItems, 'site/S54'))), []);
  assert.deepEqual(anchors(ui.threadMessages(line, ui.linkContext(boardItems, 'ask:e9'))), []);
  const hub = [...boardItems, { key: 'hub/INT-269', file: 'hub', kind: 'work', id: 'INT-269', ref: '#27', internal: true, repo: null }];
  const ticketed = [{ ts: ago(1), who: 'claude', text: '#27 was INT-269; #2988 is a PR' }];
  for (const key of ['ask:e9', 'elig/A1']) {
    assert.deepEqual(anchors(ui.threadMessages(ticketed, ui.linkContext(hub, key))).slice(0, 2), [['#selectedCard=hub%2FINT-269', '#27', false], ['#selectedCard=hub%2FINT-269', '#27', false]]);
  }
  assert.deepEqual(anchors(ui.threadMessages(ticketed, ui.linkContext(hub, 'elig/A1'))).at(-1), ['https://github.com/o/r/pull/2988', '#2988', true]);
});

// docs/adr/2026-12-08-0741-the-page-draws-stored-refs-short-on-the-boards-repo.md: a line's stored refs, drawn.
const homeItems = [
  { key: 'hub/A1', file: 'hub', kind: 'work', id: 'A1', ref: '#27', lane: 'progress', ticket: { id: 'ENG-5', url: 'https://linear.app/acme/issue/ENG-5', source: 'linear' }, repo: 'lovek4d/kickflip' },
  { key: 'hub/A2', file: 'hub', kind: 'work', id: 'A2', ref: 'A2', lane: 'todo', repo: 'lovek4d/kickflip' },
];
const kickflip = (type, id) => ({ type, project: 'lovek4d/kickflip', id });

test("a line's stored refs show short on the board's own repo and in full elsewhere, each linking to its page, and a card's ticket opens its card with its lane ring", () => {
  const refs = [kickflip('pr', 1478), kickflip('issue', 27), { type: 'issue', project: 'o/audit', id: 43 }, { type: 'pr', project: 'o/audit', id: 7 }, { type: 'linear', project: 'ENG', id: 9 }, { type: 'linear', project: 'OPS', id: 2 }];
  const msgs = threadOf('hub/A2', { lines: [{ ts: ago(1), who: 'claude', text: 'Landed {ref1}, closes {ref2}; see {ref3}, {ref4}, {ref5} and {ref6}; {ref7} stays.', refs }] });
  assert.equal(msgs.at(-1).text, 'Landed {ref1}, closes {ref2}; see {ref3}, {ref4}, {ref5} and {ref6}; {ref7} stays.');
  const html = ui.threadMessages(msgs, ui.linkContext(homeItems, 'hub/A2'));
  assert.deepEqual(anchors(html), [
    ['https://github.com/lovek4d/kickflip/pull/1478', '#1478', true],
    ['#selectedCard=hub%2FA1', '#27', false],
    ['https://github.com/o/audit/issues/43', 'o/audit#43', true],
    ['https://github.com/o/audit/pull/7', 'o/audit#7', true],
    ['https://linear.app/acme/issue/ENG-9', 'ENG-9', true],
  ]);
  assert.match(html, /#selectedCard=hub%2FA1">#27<span class="status link-lane progress"><\/span><\/a>/);
  assert.deepEqual([...ui.ringKeys(html)], ['hub/A1']);
  assert.ok(shown(html).includes('ENG-9 and OPS-2; {ref7} stays.'));
});

test("on a card's own thread its own ticket links to the issue on GitHub, and another card's ticket still opens that card", () => {
  const msgs = [{ ts: ago(1), who: 'claude', text: 'Pulled in from GitHub issue {ref1}; see {ref2}.', refs: [kickflip('issue', 27), kickflip('issue', 28)] }];
  const items = [...homeItems, { key: 'hub/A3', file: 'hub', kind: 'work', id: 'A3', ref: '#28', lane: 'todo', repo: 'lovek4d/kickflip' }];
  assert.deepEqual(anchors(ui.threadMessages(msgs, ui.linkContext(items, 'hub/A1'))), [
    ['https://github.com/lovek4d/kickflip/issues/27', '#27', true],
    ['#selectedCard=hub%2FA3', '#28', false],
  ]);
});

test("a stored ref on another repo shows in full even where the board has a card with that number", () => {
  const msgs = [{ ts: ago(1), who: 'claude', text: 'Unlike {ref1}.', refs: [{ type: 'issue', project: 'o/audit', id: 27 }] }];
  assert.deepEqual(anchors(ui.threadMessages(msgs, ui.linkContext(homeItems, 'hub/A2'))), [['https://github.com/o/audit/issues/27', 'o/audit#27', true]]);
});

test("the owner's typed #n links to the board's repo from a thread with no repo of its own, and a board of several repos leaves it unlinked", () => {
  const line = [{ ts: ago(1), who: 'love', text: 'Merge #12 first' }];
  assert.deepEqual(anchors(ui.threadMessages(line, ui.linkContext(homeItems, 'ask:e1'))), [['https://github.com/lovek4d/kickflip/pull/12', '#12', true]]);
  assert.deepEqual(anchors(ui.threadMessages(line, ui.linkContext([...homeItems, { key: 'w/B1', file: 'w', kind: 'work', id: 'B1', ref: 'B1', repo: 'o/other' }], 'ask:e1'))), []);
});

test("a bare #n on a card's own cross-repo PR links to that PR's repo, and one not on the card links to the card's repo", () => {
  const items = [{ key: 'w/A1', file: 'w', kind: 'work', ref: 'A1', repo: 'o/r', prs: [{ repo: 'Ever-Cars/evercars-backend', number: 4750 }, { repo: 'o/r', number: 12 }] }];
  const line = [{ ts: ago(1), who: 'claude', text: 'PR #4750, #12 and #99' }];
  assert.deepEqual(anchors(ui.threadMessages(line, ui.linkContext(items, 'w/A1'))), [
    ['https://github.com/Ever-Cars/evercars-backend/pull/4750', '#4750', true], ['https://github.com/o/r/pull/12', '#12', true], ['https://github.com/o/r/pull/99', '#99', true],
  ]);
});

test('a linked thread line still shows markup in its text as text', () => {
  const html = ui.threadMessages([{ ts: ago(1), who: 'love', text: '<b>INT-54</b> <img src=x>' }], ui.linkContext(boardItems, 'site/S54'));
  assert.doesNotMatch(html, /<b>|<img/);
  assert.deepEqual(anchors(html), [['#selectedCard=site%2FS54', 'INT-54', false]]);
  assert.ok(shown(html).includes('<b>INT-54</b> <img src=x>'));
});

test('a reply is Claude’s own message at its time, quoting the owner’s message only when others came between', () => {
  const msgs = [
    { ts: '2026-10-23T10:00:00Z', who: 'love', text: 'Why red?', eventId: 'e1', state: 'replied', reply: { html: '<p>Offline.</p>', at: '2026-10-23T10:20:00Z' } },
    { ts: '2026-10-23T10:10:00Z', who: 'claude', text: 'Reading app.js' },
    { ts: '2026-10-23T10:30:00Z', who: 'love', text: 'And blue?', eventId: 'e2', state: 'replied', reply: { html: '<p>Links.</p>', at: '2026-10-23T10:31:00Z' } },
  ];
  // The answered message moves down to sit above its reply, so the reply needs no quote.
  assert.deepEqual(ui.withReplies(msgs).map((m) => [m.who, m.kind || '', m.text ?? null, m.quote ?? null]), [
    ['claude', '', 'Reading app.js', null], ['love', '', 'Why red?', null], ['claude', 'reply', null, ''], ['love', '', 'And blue?', null], ['claude', 'reply', null, ''],
  ]);
  const html = ui.threadMessages(msgs);
  assert.equal((html.match(/class="msg claude reply-msg"/g) || []).length, 2);
  assert.doesNotMatch(html, /class="quote"|class="reply">/);
});

// docs/adr/2026-12-05-0220-a-waiting-message-draws-last-and-an-answered-one-above-its-answer.md
const clock = (n) => `2020-01-01T10:${String(n).padStart(2, '0')}:00.000Z`;
const said = (n, text, extra) => ({ ts: clock(n), who: 'love', kind: 'item-message', text, eventId: `e${n}`, reply: null, ...extra });
const wrote = (n, text, extra) => ({ ts: clock(n), who: 'claude', text, ...extra });
const drawn = (msgs) => ui.withReplies(msgs).map((m) => m.text ?? m.reply.md);

test('a message the orchestrator has not seen draws last, under every later line, the waiting ones in the order sent', () => {
  for (const state of ['sending', 'retrying', 'refused', 'waiting']) {
    assert.deepEqual(drawn([said(1, 'Mine', { state }), wrote(2, 'A line'), wrote(3, 'Builder reading', { kind: 'status' })]), ['A line', 'Builder reading', 'Mine'], state);
  }
  const msgs = [said(1, 'First', { state: 'waiting' }), said(2, 'Second', { state: 'replied', reply: { md: 'To second', at: clock(4) } }), said(3, 'Third', { state: 'waiting' }), wrote(5, 'Later')];
  assert.deepEqual(drawn(msgs), ['Second', 'To second', 'Later', 'First', 'Third']);
  // A bare tap's line moves as a message does; a builder's unverified calls are not the owner's, and keep their place.
  const tap = { ts: clock(1), who: 'love', kind: 'grill-more', request: true, text: 'Grill requested', eventId: 'g1', state: 'waiting' };
  assert.deepEqual(drawn([tap, wrote(2, 'calls', { kind: 'calls', state: 'waiting', calls: [] }), wrote(3, 'A line')]), ['calls', 'A line', 'Grill requested']);
});

test('a thinking message draws when the orchestrator started on it, with later lines below it', () => {
  // since is when the card became the orchestrator's topic, which can be before the message was sent; handed, when the
  // words were read, can be long before the card's turn.
  const thinking = said(2, 'Mine', { state: 'working', handed: clock(2), placed: clock(4), since: clock(1) });
  const msgs = [wrote(1, 'Topic taken'), thinking, wrote(3, 'Before pick-up'), wrote(5, 'After pick-up')];
  assert.deepEqual(drawn(msgs), ['Topic taken', 'Before pick-up', 'Mine', 'After pick-up']);
  assert.equal(ui.withReplies(msgs)[2].ts, clock(2));
  assert.deepEqual(drawn([said(1, 'Unseen', { state: 'waiting' }), thinking, wrote(5, 'Later')]), ['Mine', 'Later', 'Unseen']);
  // A tap's line that starts a wait has no handover of its own, so it draws at its time.
  const tap = { ts: clock(1), who: 'love', command: 'resume', text: 'Resumed', state: 'working', since: clock(3) };
  assert.deepEqual(drawn([tap, wrote(2, 'A line')]), ['Resumed', 'A line']);
});

test('a message stays where the orchestrator took it up once answered, with its own time, several taken up together in the order sent', () => {
  const thread = (state, extra) => [said(1, 'Asked', { state, placed: clock(4), ...extra }), said(2, 'Also', { state, placed: clock(4), ...extra }), wrote(3, 'Before'), wrote(5, 'Builder reading', { kind: 'status' }), wrote(6, 'Answer')];
  for (const state of ['working', 'answered']) assert.deepEqual(drawn(thread(state)), ['Before', 'Asked', 'Also', 'Builder reading', 'Answer'], state);
  assert.equal(ui.withReplies(thread('answered'))[1].ts, clock(1));
  // A reply that lines or messages came between quotes its message.
  const reply = { md: 'Because', at: clock(7) };
  const replied = ui.withReplies(thread('replied', { reply }));
  assert.deepEqual(replied.map((m) => m.text ?? `re: ${m.quote}`), ['Before', 'Asked', 'Also', 'Builder reading', 'Answer', 're: Asked', 're: Also']);
});

test('a message never draws below its own reply, and one never handed over draws above its first reply, else at its own time', () => {
  const reply = { md: 'Because', at: clock(4) };
  // Another agent's reply can come before the orchestrator starts on the message.
  assert.deepEqual(drawn([said(1, 'Why?', { state: 'replied', reply, placed: clock(6) }), wrote(2, 'Looking'), wrote(5, 'Later')]), ['Looking', 'Why?', 'Because', 'Later']);
  assert.deepEqual(drawn([said(1, 'Acted on', { state: 'answered', placed: null }), wrote(3, 'Later')]), ['Acted on', 'Later']);
  // Every later reply stays at its own time.
  const replied = said(1, 'Why?', { state: 'replied', reply, replies: [reply, { md: 'Also', at: clock(8) }] });
  assert.deepEqual(drawn([replied, wrote(2, 'Looking'), wrote(6, 'Between')]), ['Looking', 'Why?', 'Because', 'Between', 'Also']);
  // A reply with no time follows its message.
  assert.deepEqual(drawn([said(1, 'Old', { state: 'replied', reply: { md: 'Yes' } }), wrote(2, 'Line')]), ['Old', 'Yes', 'Line']);
});

test("a submit still waiting on one answer draws last, and a reply to another answer keeps its place, quoting it", () => {
  const submit = said(1, 'a1\n\na2', { kind: 'owner-answer', state: 'waiting', answers: [{ eventId: 'a1', state: 'waiting', text: 'a1' }, { eventId: 'a2', state: 'replied', text: 'a2', reply: { md: 'To a2', at: clock(2) } }] });
  const out = ui.withReplies([submit, wrote(3, 'Line')]);
  assert.deepEqual(out.map((m) => m.text ?? m.reply.md), ['To a2', 'Line', 'a1\n\na2']);
  assert.equal(out[0].quote, 'a2');
});

test('the window opens at a waiting message without hiding it once it is answered', () => {
  const msgs = [wrote(1, 'One'), wrote(2, 'Two'), said(3, 'Three', { state: 'waiting' }), wrote(4, 'Four'), said(5, 'Five', { state: 'waiting' }), said(6, 'Six', { state: 'waiting' })];
  const words = (html) => [...html.matchAll(/>(One|Two|Three|Four|Five|Six|Seven)</g)].map((m) => m[1]);
  const read = { seenAt: clock(59), more: 0, upto: clock(6) };
  assert.deepEqual(words(ui.threadMessages(msgs, {}, read)), ['Three', 'Five', 'Six']);
  const from = ui.threadFrom(msgs, read);
  const answered = [...msgs.slice(0, 2), { ...msgs[2], state: 'answered', placed: clock(7) }, ...msgs.slice(3), wrote(8, 'Seven')];
  const after = words(ui.threadMessages(answered, {}, { ...read, from }));
  assert.deepEqual(after.slice(after.indexOf('Three')), ['Three', 'Seven', 'Five', 'Six']);
  assert.ok(!after.includes('One') && !after.includes('Two'));
  // Taken up, it moves up to that time, still inside the window.
  const seen = [...msgs.slice(0, 2), { ...msgs[2], state: 'working', placed: clock(7) }, ...msgs.slice(3), wrote(8, 'Seven')];
  assert.deepEqual(words(ui.threadMessages(seen, {}, { ...read, from })), ['Three', 'Seven', 'Five', 'Six']);
});

test('an HTML line and a reply link refs in their text but leave existing links and preformatted text alone', () => {
  const links = ui.linkContext(boardItems, 'site/S54');
  const html = ui.threadMessages([
    { ts: ago(2), who: 'claude', html: '<p>See <a href="https://x.test/">INT-54 notes</a> &amp; INT-54 at https://x.test/b?c=1&amp;d=2 &rarr; done</p><pre>INT-54</pre>' },
    { ts: ago(1), who: 'love', text: 'Is INT-56 filed?', eventId: 'e1', reply: { html: '<p>Yes, INT-56 &mdash; see ENG-2310.</p>' }, state: 'replied' },
  ], links);
  assert.deepEqual(anchors(html), [
    ['https://x.test/', 'INT-54 notes', false],
    ['#selectedCard=site%2FS54', 'INT-54', false],
    ['https://x.test/b?c=1&amp;d=2', 'https://x.test/b?c=1&d=2', true],
    ['#selectedCard=site%2FINT-56', 'INT-56', false],
    ['#selectedCard=site%2FINT-56', 'INT-56', false],
    ['https://linear.app/acme/issue/ENG-2310', 'ENG-2310', true],
  ]);
  assert.match(html, /&rarr; done<\/p><pre>INT-54<\/pre>/);
  assert.match(html, /INT-56<\/a> &mdash; see/);
});

test('a fence under a list item stays a block inside the item, with its lines and indent kept', () => {
  const html = ui.markdown('1. Run this:\n   ```\n   terraform apply \\\n     -target=a.b\n   ```\n2. Then <done>');
  assert.match(html, /<ol><li>Run this:<div class="code-block">.*<pre><code>terraform apply \\\n  -target=a\.b<\/code><\/pre><\/div><\/li><li>Then &lt;done&gt;<\/li><\/ol>/s);
});

test('a fenced block is shown verbatim, with no markdown or link processing', () => {
  const html = ui.markdown('```\n**x** [a](https://x.test) `y`\n```');
  assert.match(html, /<code>\*\*x\*\* \[a\]\(https:\/\/x\.test\) `y`<\/code>/);
  assert.doesNotMatch(html, /<strong>|<a /);
});

test('a question card and a full plan link refs too, to the board page from another page', () => {
  const onPage = ui.linkContext(boardItems, 'site/S54', { base: './' });
  const q = { ...question, question: 'Keep INT-54?', context: 'See ENG-2310', state: 'replied', answers: [{ ts: ago(1), choice: 'A', note: 'Like INT-56', reply: { html: '<p>Done in INT-54</p>' } }] };
  assert.deepEqual(anchors(ui.questionCard(q, { links: onPage })), [
    ['./#selectedCard=site%2FS54', 'INT-54', false],
    ['https://linear.app/acme/issue/ENG-2310', 'ENG-2310', true],
    ['./#selectedCard=site%2FINT-56', 'INT-56', false],
    ['./#selectedCard=site%2FS54', 'INT-54', false],
  ]);
  assert.deepEqual(anchors(ui.markdown('Builds on INT-54, see [notes](https://x.test/n).\n\n```\nINT-54\n```', onPage)), [
    ['./#selectedCard=site%2FS54', 'INT-54', false], ['https://x.test/n', 'notes', true],
  ]);
});

test('the rules editor sends the whole list with the ids it loaded, tags Claude\'s rules, and takes colours only from colors.css', () => {
  const ctx = vm.createContext({ Date: PageDate });
  vm.runInContext(fs.readFileSync(new URL('./public/rules-editor.js', import.meta.url), 'utf8'), ctx);
  const ed = ctx.RulesEditor;
  const list = ed.rows([{ id: 'r1', text: 'Ask first', by: 'claude', at: 'x' }, { id: 'r2', text: 'Screenshots <b>', by: 'owner', at: 'x' }]);
  assert.match(ed.render(list), /Added by Claude/);
  assert.equal(text(ed.render(list)).match(/Added by Claude/g).length, 1);
  assert.match(ed.render(list), /Screenshots &lt;b&gt;/);
  assert.doesNotMatch(ed.render(list, { readOnly: true }), /<button/);
  assert.match(ed.render([], { empty: 'None.' }), /None\./);
  const html = ed.render(list, { buttons: { quiet: 'btn quiet', icon: 'ghost' } });
  assert.match(html, /class="ghost" data-act="remove"/);
  assert.doesNotMatch(html, /data-act="(undo|done|cancel|save)"/);
  assert.match(ed.render(list, { editing: { r1: undefined } }), /<textarea class="rule-input"[^>]*>Ask first<\/textarea>/);
  assert.match(ed.render(list, { editing: { r1: 'Ask before main' } }), /<textarea class="rule-input"[^>]*>Ask before main<\/textarea>/);
  assert.match(ed.render(list, { editing: { r1: undefined } }), /<div class="rule-need" hidden>/);
  assert.match(ed.render(list, { editing: { r1: '' } }), /<div class="rule-need"><span>A rule needs words\.<\/span><button[^>]*data-act="remove"/);
  assert.doesNotMatch(ed.render(list, { editing: { r1: undefined } }), /<button[^>]*data-act="(done|cancel)"/);
  list[0].text = 'Ask before main';
  list.push({ key: 'r3', id: 'r3', text: 'New', by: 'owner' });
  assert.deepEqual(plain(ed.payload(list, new Set(['r1', 'r2', 'r3']), new Map([['r1', 'Ask first'], ['r2', 'Screenshots <b>']]))), { rules: [{ id: 'r1', text: 'Ask before main' }, { id: 'r2' }, { id: 'r3', text: 'New' }], base: ['r1', 'r2', 'r3'] }, 'an unchanged rule goes without its text');

  const shared = definedIn(colorsCss);
  assert.deepEqual([...usedIn(ed.CSS)].filter((v) => !shared.has(v)), []);
  assert.doesNotMatch(ed.CSS, /#[0-9a-f]{3,6}\b|rgb/i);
});

test('the GitHub mark opens the Hub links sheet, with a red dot while a link is broken, and a new board shows its setup checklist', () => {
  const checks = { at: ago(4 / 60), every: 30, late: false };
  const links = [{ link: 'github', ok: true, detail: '1 open PR, all in the last check.' }, { link: 'events', ok: false, detail: 'No watcher is running <now>.' }];
  assert.match(ui.githubLine(checks), /<button class="ghost gh-links" type="button" data-hub-links [^>]*aria-label="Hub links"/);
  assert.doesNotMatch(ui.githubLine(checks, { links: [links[0]] }), /links-dot/);
  const broken = ui.githubLine(checks, { links });
  assert.match(broken, /aria-label="Hub links: 1 not working"[^>]*><svg class="gh-mark"[^]*<span class="links-dot"/);
  assert.equal(text(broken), 'GitHub 4 min');
  const list = ui.linksList(links);
  assert.equal(text(list), 'GitHub polling 1 open PR, all in the last check. Events No watcher is running <now>.');
  assert.match(list, /<span class="it it-green"><span class="it-i it-dot" role="img" aria-label="Working">[^]*<span class="it it-red"><span class="it-i it-dot" role="img" aria-label="Not working">/);
  assert.match(ui.linksList(null), /doesn't list this board/);
  const settling = [links[0], { ...links[1], state: 'settling' }];
  assert.doesNotMatch(ui.githubLine(checks, { links: settling }), /links-dot/);
  assert.match(ui.linksList(settling), /<span class="it it-grey"><span class="it-i it-dot" role="img" aria-label="Settling">[^]*Settling: No watcher/);
  assert.match(ui.githubLine(checks, { links: [links[0], { ...links[1], state: 'broken' }] }), /links-dot/);
  assert.equal(ui.setupCard(null), '');
  const setup = ui.setupCard({ events: false, github: true });
  assert.equal(text(setup), 'Connecting this board Waiting for Claude to answer the ping GitHub checks reach this board');
  assert.match(setup, /it-orange"><span class="it-i it-dot" aria-hidden="true"><\/span><span class="it-w">Waiting for Claude[^]*it-green"[^]*GitHub checks reach/);
  assert.equal(text(ui.setupCard({ events: false })), 'Connecting this board Waiting for Claude to answer the ping');
  const remote = ui.remoteLine({ host: 'gitlab.com', name: 'gitlab.com/acme/firmware' }, { links });
  assert.match(remote, /data-hub-links[^>]*aria-label="Hub links: 1 not working"/);
  assert.doesNotMatch(remote, /GitHub|data-check-github/);
  assert.equal(text(remote), 'gitlab.com/acme/firmware');
});

test('usage stays within the Hub link and its card shows both windows, reset, stale and missing readings', () => {
  const at = new Date(NOW).toISOString();
  const resets_at = new Date(NOW + 3600_000).toISOString();
  const live = (used_percentage) => ({ used_percentage, resets_at, state: 'live', tone: toneOf('live', used_percentage) });
  const usage = { claude: { at, five_hour: live(80), seven_day: live(90) }, codex: { at, five_hour: live(42), seven_day: null } };
  const html = ui.sidebar({ usage }, { here: '_hub/' });
  const hub = /<a class="sb-row on sb-hub-usage"[^>]*>([^]*?)<\/a>/.exec(html)[1];
  assert.equal((hub.match(/class="u-bar"/g) || []).length, 3);
  assert.match(text(hub), /Hub Claude 80% · resets .* Claude week 90% · resets .* Codex 42% · resets/);
  assert.doesNotMatch(hub, /<a|<button|popover|dialog/);
  const card = context.HubUI.usageCard(usage);
  assert.match(text(card), /^Usage Claude read .*5-hour 80% · resets .*Week 90% · resets .*Codex read .*No reading/);
  assert.match(card, /u-tone-high/);
  assert.match(card, /u-tone-full/);
  assert.doesNotMatch(card, /Raw readings|<button|<details/);
  usage.claude.five_hour = { ...live(0), state: 'reset' };
  assert.match(text(ui.sidebar({ usage })), /Claude · reset /);
  assert.match(text(context.HubUI.usageCard(usage)), /5-hour Reset /);
  usage.claude.five_hour = { ...live(95), state: 'stale', tone: toneOf('stale', 95) };
  const stale = ui.sidebar({ usage });
  assert.match(text(stale), /Claude · last seen/);
  assert.match(stale, /u-tone-stale/);
  assert.doesNotMatch(stale, /95%/);
  assert.match(text(context.HubUI.usageCard(usage)), /95% at/);
  usage.claude = null;
  assert.doesNotMatch(ui.sidebar({ usage }), /u-name">Claude/);
  assert.doesNotMatch(context.HubUI.usageCard(usage), /title">Claude/);
  assert.equal(context.HubUI.usageCard({ claude: null, codex: null }), '');
  assert.equal(ui.usageTone(live(80)), 'high');
  assert.equal(ui.usageTone(null), 'none');
});

// [A usage bar turns orange by twice the buffer left or 10% left, and red at the buffer](../docs/adr/2026-12-30-2213-a-usage-bar-turns-orange-by-twice-the-buffer-or-10-percent-left.md)
test('the sidebar shows a product’s week as a second bar once it is orange or red, Claude’s and Codex’s alike', () => {
  const resets_at = new Date(NOW + 3600_000).toISOString();
  const win = (used, line, state = 'live') => ({ used_percentage: state === 'reset' ? 0 : used, resets_at, state, tone: toneOf(state, state === 'reset' ? 0 : used, line) });
  const hub = (product, week, line, state) => {
    const usage = { [product]: { at: resets_at, five_hour: win(34, line), seven_day: win(week, line, state) } };
    return /<a class="sb-row on sb-hub-usage"[^>]*>([^]*?)<\/a>/.exec(ui.sidebar({ usage }, { here: '_hub/' }))[1];
  };
  const bars = (html) => (html.match(/class="u-bar"/g) || []).length;
  for (const [product, name] of [['claude', 'Claude'], ['codex', 'Codex']]) {
    assert.deepEqual([[89, 100], [90, 100], [79, 90], [80, 90], [59, 80], [60, 80]].map(([week, line]) => bars(hub(product, week, line))), [1, 2, 1, 2, 1, 2], name);
    assert.match(text(hub(product, 86, 90)), new RegExp(`${name} 34% · resets .* ${name} week 86% · resets `));
    assert.match(hub(product, 86, 90), new RegExp(`u-tone-high"><span class="u-line"><span class="u-name">${name} week`));
    assert.match(hub(product, 100, 100), new RegExp(`u-tone-full"><span class="u-line"><span class="u-name">${name} week`));
    assert.equal(bars(hub(product, 95, 90, 'stale')), 1);
    assert.equal(bars(hub(product, 95, 90, 'reset')), 1);
  }
});

// docs/adr/2026-11-19-0602-one-hub-wide-build-cap-boards-take-turns.md
// docs/adr/2026-11-19-0800-every-hub-limit-takes-the-same-turns.md
test('Capacity, its own section, draws Maximum tasks in progress, a stepper posting one fewer or one more, from 1 to 99, then Resume agents up to', () => {
  const card = (tasksInProgress, resumeUpTo = 150) => context.HubUI.capacityCard({ tasksInProgress, resumeUpTo });
  const both = card(4);
  // Each number is a box to type in, so it is no text of the card's.
  assert.match(text(both), /^Capacity Maximum tasks in progress − \+ Hub-wide\. Each counts from its build starting until it merges\. Boards take turns, one task each\. Resume agents up to − \+ Past this, a fresh agent takes over from a handoff\.$/);
  const boxes = (html) => [...html.matchAll(/<input class="ub-box" type="text" inputmode="numeric"[^>]* value="([^"]*)">/g)].map((m) => m[1]);
  assert.deepEqual(boxes(card(4, 160)), ['4', '160k']);
  assert.doesNotMatch(both, /<output/);
  // [How long a session can be and still resume is a hub setting](../docs/adr/2026-12-30-1905-how-long-a-session-can-be-and-still-resume-is-a-hub-setting.md): 50k to 500k, 25k a tap.
  assert.match(both, /action="\/_hub\/settings\/resume-up-to" role="group" aria-label="Resume agents up to"[^>]*><button name="value" value="125" aria-label="25k tokens fewer">[^]*value="175" aria-label="25k tokens more">/);
  assert.match(card(1, 160), /value="150" aria-label="25k tokens fewer"[^]*value="175" aria-label="25k tokens more"/);
  assert.match(card(1, 50), /value="50" aria-label="25k tokens fewer" disabled/);
  assert.match(card(1, 500), /value="500" aria-label="25k tokens more" disabled/);
  assert.match(both, /<section class="capacity"><h2 class="label">Capacity<\/h2><div class="group"><div class="block">/);
  assert.match(both, /form class="segments ub-step" method="post" action="\/_hub\/settings\/tasks-in-progress" role="group" aria-label="Maximum tasks in progress"[^>]*><button name="value" value="3" aria-label="One fewer">/);
  assert.match(card(1), /value="1" aria-label="One fewer" disabled/);
  assert.match(card(99), /value="99" aria-label="One more" disabled/);
  const usage = context.HubUI.usageCard({ claude: { at: new Date(NOW).toISOString(), five_hour: null, seven_day: null } }, null, null, { model: 'auto', builder: 'Claude' });
  assert.doesNotMatch(usage, /tasks-in-progress/, 'Usage keeps no capacity row');
});

// docs/adr/2026-12-04-2008-hub-settings-priority-and-the-pull-takes-the-oldest-first.md
test('Priority, its own section, draws Agents then Builds and test suites, each Background or Normal', () => {
  const card = (builders, tests) => context.HubUI.priorityCard({ builders: buildersPriorityView(builders), testSuites: testSuitesPriorityView(tests) });
  const both = card(false, true);
  assert.match(both, /^<section class="priority"><h2 class="label">Priority<\/h2><div class="group">/);
  assert.match(text(both), /^Priority Agents Background Normal Agents run at background priority\. The Mac stays responsive while they run slower\. Builds and test suites Background Normal Builds, test suites and other heavy work finish sooner, but the Mac slows while they run\.$/);
  assert.match(both, /action="\/_hub\/settings\/builders-normal-priority"[^]*value="background" aria-pressed="true"[^]*value="normal" aria-pressed="false"/);
  assert.match(both, /action="\/_hub\/settings\/tests-normal-priority"[^]*value="background" aria-pressed="false"[^]*value="normal" aria-pressed="true"/);
  assert.match(text(card(true, false)), /Agents finish sooner, but the Mac slows while they run\. Builds and test suites Background Normal Builds, test suites and other heavy work run at background priority\. The Mac stays responsive while they run slower\.$/);
});

test('the pause line stepper, both tools’ ticks, banners and status slots follow the gate', () => {
  const resets_at = new Date(NOW + 3600_000).toISOString();
  const until = ui.usageClock(resets_at);
  const reading = { at: new Date(NOW).toISOString(), five_hour: { used_percentage: 91, resets_at, state: 'live' }, seven_day: null };
  const live = (used_percentage) => ({ used_percentage, resets_at, state: 'live' });
  const gateOf = (five, keepGoing, week = null) => usageGate({ claude: { five_hour: live(five), seven_day: week && live(week) }, keepGoing, now: NOW });
  const pause = gateOf(91);
  const hub = context.HubUI;
  const card = hub.usageCard({ claude: reading, codex: reading }, null, pause);
  // The number is a box to type in, so it is no text of the card's.
  const box = (html) => /<input class="ub-box( off)?" type="text" inputmode="numeric"[^>]* value="([^"]*)">/.exec(html)?.[2];
  assert.match(text(card), /Codex .*Pause work at 10% buffer − \+/);
  assert.equal(box(card), '90%');
  assert.match(text(card), /Claude’s new work waits.*Codex hands its work to Claude agents/);
  for (const builder of ['Opus', 'Sonnet']) assert.match(text(hub.usageCard({ claude: reading }, null, pause, { model: builder.toLowerCase(), builder })), new RegExp(`Codex hands its work to ${builder} agents`));
  assert.equal([...card.matchAll(/class="ub-mark" style="left:90%"/g)].length, 4);
  assert.match(card, /form class="segments ub-step" method="post" action="\/_hub\/settings\/pause-at"/);
  assert.match(card, /value="85" aria-label="Pause 5% sooner"/);
  assert.match(card, /value="95" aria-label="Pause 5% later"/);
  const lowest = hub.usageCard({ claude: reading }, null, { ...pause, pause_at: 1 });
  assert.match(lowest, /Pause 5% sooner" disabled/);
  assert.match(text(lowest), /99% buffer/);
  const off = hub.usageCard({ claude: reading }, null, { ...pause, pause_at: 100 });
  assert.match(text(off), /No buffer − \+ Off: work keeps going until usage runs out/);
  assert.equal(box(off), 'Off');
  assert.match(off, /class="ub-box off"/);
  assert.match(off, /Pause 5% later" disabled/);
  assert.doesNotMatch(off, /class="ub-mark"/);
  // From a number off the fives, − and + go to the next five, and a step stops at 1 and 100.
  for (const [at, fewer, more] of [[93, 90, 95], [97, 95, 100], [51, 50, 55], [5, 1, 10], [3, 1, 5]]) {
    const odd = hub.usageCard({ claude: reading }, null, { ...pause, pause_at: at });
    assert.equal(box(odd), `${at}%`);
    assert.match(text(odd), new RegExp(`${100 - at}% buffer`));
    assert.match(odd, new RegExp(`value="${fewer}" aria-label="Pause 5% sooner"[^]*value="${more}" aria-label="Pause 5% later"`));
  }
  assert.match(hub.usageCard({ claude: reading }, null, { ...pause, pause_at: 1 }), /value="5" aria-label="Pause 5% later"/);
  const banner = hub.pauseBanner(pause);
  assert.match(text(banner), /Work paused: Claude’s 5‑hour usage is at 91%. Resumes at/);
  assert.match(banner, /action="\/_hub\/settings\/keep-going"/);
  assert.match(banner, /name="value" value="on">Keep going/);
  const weekly = hub.pauseBanner(gateOf(10, undefined, 91));
  assert.match(text(weekly), /weekly usage is at 91%. Resumes /);
  assert.doesNotMatch(text(weekly), /Resumes at/);
  const keep = { window: 'five_hour', until: resets_at };
  const going = hub.pauseBanner(gateOf(91, keep));
  assert.match(going, /hold-banner ub-banner ub-going/);
  assert.match(text(going), /Past the buffer: spending usage until .* Stop/);
  assert.match(going, /<button class="btn quiet" name="value" value="off">Stop/);
  assert.equal(hub.pauseBanner({ state: 'normal' }), '');
  // docs/adr/2026-11-06-1249-the-pause-line-reads-every-headless-agents-usage.md
  const near = gateOf(84);
  const slowing = hub.pauseBanner(near);
  assert.match(slowing, /class="hold-banner ub-banner" role="status"/);
  assert.equal(text(slowing), 'Approaching usage limit, reducing parallel tasks in progress Keep going');
  assert.match(slowing, /action="\/_hub\/settings\/keep-going"><button class="btn quiet" name="value" value="on">/);
  const together = hub.pauseBanner(gateOf(84, { ...keep, near: true }));
  assert.match(together, /hold-banner ub-banner ub-going/);
  assert.match(text(together), /^Approaching usage limit: tasks in progress back to the full cap until .* Stop$/);
  assert.match(together, /name="value" value="off"/);
  assert.equal(hub.pauseBanner(gateOf(50)), '');
  const chips = [{ lane: 'todo', text: '3 todo' }];
  // The Hub row alone says paused: a board's row keeps its own word (hub/home.mjs boardStatus).
  const sites = [{ route: 'a', title: 'A', board: true, icon: '', sub: { status: { shape: 'pulse', colour: 'blue', word: 'thinking', since: ago(5 / 60) }, stale: false, chips } }];
  const sidebar = ui.sidebar({ pause, sites, hub: { tone: 'ok', word: 'healthy', detail: 'up' } }, { now: NOW });
  assert.equal([...sidebar.matchAll(PAUSED)].length, 1);
  assert.equal(text(sidebar).includes(`until ${until}`), false, 'the time is Host load’s to say');
  assert.match(text(sidebar), /thinking \(5m\) 3 todo/);
  // A stale row: the last word and chips, flat grey, with no pulse, no duration and nothing else.
  const stale = ui.sidebar({ pause, sites: [{ ...sites[0], sub: { ...sites[0].sub, stale: true } }], hub: { tone: 'ok', word: 'healthy', detail: 'up' } }, { now: NOW });
  assert.match(stale, /<span class="sb-status stale"><span class="it it-grey"><span class="it-i it-dot" aria-hidden="true"><\/span><span class="it-w">thinking<\/span><\/span><span class="lcs"><span class="lc lc-todo">3 todo<\/span><\/span><\/span>/);
});

// [The usage limit pauses the orchestrator, and the buffer pauses only the agents](../docs/adr/2026-12-25-1145-the-usage-limit-pauses-the-orchestrator-and-the-buffer-only-the-agents.md)
test("the pause banner's icon and tint are grey while work is paused, red while going, and orange while parallel tasks reduce", () => {
  const css = fs.readFileSync(new URL('./public/hub.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selectors, body]) => ({ selectors: selectors.split(/,(?![^()]*\))/).map((x) => x.trim()), body }));
  // The colour tokens a banner of these classes takes, from the last rule that names each of its box and its icon.
  const tones = (html) => {
    const classes = /class="(hold-banner[^"]*)"/.exec(html)[1].split(' ');
    const toneOfPart = (part) => {
      const hit = rules.filter((r) => r.selectors.some((x) => {
        const m = /^\.hub-view \.hold-banner((?:\.[\w-]+)*)(.*)$/.exec(x);
        return m && m[2] === part && m[1].split('.').filter(Boolean).every((c) => classes.includes(c));
      })).at(-1);
      return [...new Set([...hit.body.matchAll(/var\(--color-(\w+)\)/g)].map((m) => m[1]))];
    };
    return { box: toneOfPart(''), icon: toneOfPart(' > svg') };
  };
  const red = { box: ['danger'], icon: ['danger'] };
  const orange = { box: ['notice'], icon: ['notice'] };
  const grey = { box: ['quiet'], icon: ['quiet'] };
  const later = new Date(NOW + 3600_000).toISOString();
  const gate = (used, more) => usageGate({ claude: { five_hour: { used_percentage: used, resets_at: later, state: 'live' } }, now: NOW, ...more });
  const draw = (pause) => plain(tones(context.HubUI.pauseBanner(pause)));
  assert.deepEqual(draw(gate(91)), grey, 'work paused by usage');
  assert.deepEqual(draw(gate(100)), grey, 'at the limit');
  assert.deepEqual(draw(usageGate({ hubPause: later, now: NOW })), grey, 'work paused by hand');
  assert.deepEqual(draw(gate(84)), orange, 'reducing parallel tasks');
  assert.deepEqual(draw(gate(91, { keepGoing: { window: 'five_hour', until: later } })), red, 'going, as before');
});

// docs/adr/2026-11-05-1849-pause-board-and-pause-hub-pause-new-work-by-hand.md
test("Pause hub reads paused on the Hub row, with Resume on its banner, and not on a board's row", () => {
  const resets_at = new Date(NOW + 3600_000).toISOString();
  const until = ui.usageClock(resets_at);
  const pause = usageGate({ hubPause: resets_at, now: NOW });
  const working = { status: { shape: 'pulse', colour: 'orange', word: 'working' }, stale: false, chips: null };
  const banner = context.HubUI.pauseBanner(pause);
  assert.equal(text(banner), `Work paused: you paused the hub. Resumes at ${until}. Resume`);
  assert.match(banner, /hold-banner ub-banner ub-paused/);
  assert.match(banner, /action="\/_hub\/settings\/hub-pause"><button class="btn quiet" name="pause" value="off">Resume/);
  const sites = [{ route: 'a', title: 'A', board: true, icon: '', sub: working }, { route: 'b', title: 'B', board: true, icon: '', sub: working }];
  const hubPaused = ui.sidebar({ pause, sites, hub: { tone: 'ok', word: 'healthy', detail: 'up' } });
  assert.deepEqual([[...hubPaused.matchAll(PAUSED)].length, [...hubPaused.matchAll(/>working</g)].length], [1, 2], 'the Hub row alone');
});

// docs/adr/2026-11-06-0106-a-busy-mac-holds-new-work.md
test("a busy host reads busy on the Hub row, not on a board's, and Health has a Machine row", () => {
  const machine = { state: 'busy', reason: 'memory pressure critical', since: new Date(NOW - 42 * 60_000).toISOString() };
  const working = { status: { shape: 'pulse', colour: 'orange', word: 'working', since: ago(5 / 60) }, stale: false, chips: [{ lane: 'todo', text: '3 todo' }] };
  const sites = [{ route: 'a', title: 'A', board: true, icon: '', sub: working }, { route: 'p', title: 'P', board: false, icon: '', sub: null }];
  const busy = ui.sidebar({ pause: { state: 'normal', machine }, sites, hub: { tone: 'ok', word: 'healthy', detail: 'up' } });
  assert.equal([...busy.matchAll(/it-orange"><span class="it-i it-dot" aria-hidden="true"><\/span><span class="it-w">busy/g)].length, 1, 'the Hub row alone');
  assert.match(text(busy), /working \(5m\) 3 todo/, 'a board keeps its own status');
  assert.match(busy, /<span class="it it-orange" data-since="[^"]+" data-word="working"><span class="it it-current"><span class="it-i it-pulse" aria-hidden="true"><\/span><\/span>working/, 'its working dot pulses');
  const calm = ui.sidebar({ pause: { state: 'normal', machine: { state: 'normal', reason: null } }, sites, hub: { tone: 'ok', word: 'healthy', detail: 'up' } });
  assert.doesNotMatch(calm, />busy</);
  assert.match(calm, />working \(5m\)</);
  const row = context.HubUI.machineRow(machine);
  assert.equal(text(row), 'Machine busy · memory pressure critical (42m)');
  assert.match(row, /<span class="st wait">busy<\/span>/);
  assert.equal(text(context.HubUI.machineRow({ state: 'normal', reason: null })), 'Machine normal');
  assert.match(context.HubUI.machineRow({ state: 'normal', reason: null }), /<span class="st ok">normal<\/span>/);
});

test('a Forever Pause hub reads until you resume on the banner and in Host load', () => {
  const pause = usageGate({ hubPause: 'forever', now: NOW });
  assert.equal(text(context.HubUI.pauseBanner(pause)), 'Work paused: you paused the hub until you resume. Resume');
  assert.equal(text(ui.loadStatus({ pause, sites: [], hub: { tone: 'ok', word: 'healthy', detail: '' } }, NOW)), 'paused until you resume');
});

// docs/adr/2026-11-06-0800-the-update-row-shows-only-new-version-and-reload.md
test('the update row reads the new version, or New version when none is known, with Reload only, shows nothing otherwise, and spins while reloading', () => {
  assert.equal(ui.updateRow(null), '');
  const ready = ui.updateRow('ready');
  assert.match(ready, /<button type="button" class="sb-row sb-update-row" data-app-reload>/);
  assert.equal(text(ready), 'New version Reload');
  assert.equal(text(ui.updateRow('ready', '0.5.1')), 'v0.5.1 Reload');
  const reloading = ui.updateRow('reloading');
  assert.match(reloading, /data-app-reload disabled aria-busy="true"/);
  assert.equal(text(reloading), 'New version Reload');
  // The hub's npm pull state is no part of the sidebar's data, so a stale field draws nothing.
  const html = ui.sidebar({ sites: [], upgrade: { state: 'failed', version: '0.4.0' } });
  assert.match(html, /<div class="sb-update" role="status"><\/div>/);
});

// docs/adr/2026-11-17-1015-new-code-restarts-by-itself-with-no-restart-row.md
test("the sidebar's update slot holds only Reload: new server or hub code adds no Restart row", () => {
  const data = { sites: [{ route: 'shop', title: 'Shop', board: true, newServer: true }], newHub: true };
  const slot = (html) => /<div class="sb-update" role="status">(.*?)<\/div><div class="sb-scroll">/s.exec(html)[1];
  assert.equal(slot(ui.sidebar(data, { here: 'shop' })), '');
  assert.equal(slot(ui.sidebar(data, { here: '_hub/' })), '');
  assert.equal(text(slot(ui.sidebar(data, { here: 'shop', update: 'ready' }))), 'New version Reload');
  assert.equal(ui.restartRow, undefined);
});

// docs/adr/2026-11-03-2024-every-in-progress-card-shows-its-phase-bars.md
test("a card's phase bars enter as it lands in In Progress, empty or not, fill as it reaches more phases, leave as it goes, and are still otherwise", () => {
  const reached = (it) => ui.phaseStrip(it)?.done ?? null;
  assert.equal(reached({ lane: 'progress', builder: { phase: 'working' } }), 2);
  assert.equal(reached({ lane: 'progress', builder: { phase: null } }), 0);
  assert.equal(reached({ lane: 'progress', waitsOn: 'checking' }), 3);
  // The quick check, the orchestrator's check and the full tests are one stage.
  for (const more of [{}, { land: { check: { commit: 'abc1234' } }, landLine: { words: 'Verifying · quick check', tone: 'live', since: ago(1) } }, { landLine: { words: 'Verifying · full tests', tone: 'live', since: ago(1) } }]) {
    const strip = ui.phaseStrip({ lane: 'progress', waitsOn: 'checking', ...more });
    assert.deepEqual([strip.done, strip.now, strip.label], [3, 2, 'Verifying, step 3 of 3']);
  }
  assert.equal(reached({ lane: 'todo', builder: { phase: 'working' } }), null);
  assert.equal(reached({ lane: 'progress', builder: { planner: true, phase: 'working' } }), null);
  assert.equal(ui.phaseMotion(undefined, 0), 'enter');
  assert.equal(ui.phaseMotion(null, 5), 'enter');
  assert.equal(ui.phaseMotion(0, 1), 'fill');
  assert.equal(ui.phaseMotion(1, 3), 'fill');
  assert.equal(ui.phaseMotion(5, 5), null);
  assert.equal(ui.phaseMotion(3, 1), null);
  assert.equal(ui.phaseMotion(0, null), 'leave');
  assert.equal(ui.phaseMotion(null, null), null);
});

test("a card waiting on its owner step reads the step as its orange Next, with Done as a check icon where the bump sits", () => {
  const step = 'Add the npm trusted publisher';
  const waiting = { ...workCard, lane: 'review', waitsOn: 'owner', next: step, action: { kind: 'close', url: '#selectedCard=w%2FB5&reply', label: step, step }, bumpable: false };
  assert.deepEqual(lines(workLines(waiting)).slice(0, 2), ['ENG-1 Five', `Next: ${step}`]);
  assert.match(workLines(waiting), /<div class="line3 sub next">Next: /);
  assert.match(workLines({ ...waiting, action: null, waitsOn: null, nextInfo: true }), /<div class="line3 sub next info">Next: /, 'a Next for the owner to read is blue');
  assert.match(workLines(waiting), /<div class="ask-actions"><button type="button" class="ghost icon owner-done" data-confirm="finish" data-key="w\/B5" aria-label="Done" title="Done: Add the npm trusted publisher"><svg/);
  assert.doesNotMatch(workLines({ ...waiting, action: null }), /owner-done/);
  // docs/adr/2026-11-22-0200-a-card-carries-board-only-tags.md: every card has its "…", beside the check.
  assert.match(workLines(waiting), /<div class="ask-actions"><button type="button" class="ghost icon owner-done"[^]*?<\/button><button type="button" class="ghost icon card-more" data-card-menu="w\/B5"/);
});

// docs/adr/2026-11-24-2330-a-cards-top-right-offers-the-owners-next-in-one-tap.md
test("a card's top right holds one bare glyph that follows the card's action: Start or Done's check, never questions", () => {
  const slot = (it) => (workLines(it).match(/<div class="ask-actions">(<button[^]*?<\/button>)?<button type="button" class="ghost icon card-more"/) || [])[1] || '';
  const step = 'Add the npm trusted publisher';
  const done = { ...workCard, lane: 'review', action: { kind: 'close', url: '#', label: step, step }, bumpable: false };
  const withAction = (kind) => ({ ...workCard, lane: 'todo', questions: { open: 1, first: 'q1' }, action: { kind, url: '#', label: kind } });
  assert.match(slot(done), /class="ghost icon owner-done" data-confirm="finish"/);
  // Each action kind maps to its glyph or to none, as the card's action flag does.
  const glyphOf = { implement: 'implement', close: 'finish' };
  for (const kind of ['stalled', 'script', 'pick', 'questions', 'merge', 'implement', 'close', 'ready', 'steps']) {
    const want = glyphOf[kind];
    const got = slot(withAction(kind));
    if (want) assert.match(got, new RegExp(`data-confirm="${want}" data-key="w/B5"`), kind);
    else assert.equal(got, '', kind);
  }
  assert.match(slot(withAction('implement')), /^<button type="button" class="ghost icon owner-done" data-confirm="implement" data-key="w\/B5" aria-label="Start" title="Start"/);
  // Open questions take no slot.
  const open = { questions: { open: 2, answered: 0, replied: 0, first: 'q1' } };
  assert.doesNotMatch(workLines({ ...done, ...open }), /data-questions/);
  assert.equal(slot({ ...withAction('questions'), ...open }), '');
  assert.equal(slot({ ...withAction('implement'), action: null }), '');
  assert.equal(slot({ ...workCard, lane: 'progress' }), '');
});

// docs/adr/2026-11-17-1100-a-cards-menu-narrows-the-board-to-its-chain.md
test("a card's chain is its links walked both ways, one hop: the card and its direct links", () => {
  const link = (key) => ({ key, ref: key.slice(2) });
  const cards = [
    { key: 'w/P', children: [link('w/A'), link('w/B'), link('w/C')] },
    { key: 'w/A', parent: link('w/P'), related: [link('w/R')] },
    { key: 'w/B', parent: link('w/P'), blocks: [link('w/C')] },
    { key: 'w/C', parent: link('w/P'), blockers: [link('w/B')], children: [link('w/F')] },
    { key: 'w/F', parent: link('w/C') },
    { key: 'w/R', related: [link('w/A'), link('w/GONE')] },
    { key: 'w/U' },
  ];
  const byKey = new Map(cards.map((c) => [c.key, c]));
  const chain = (root) => [...ui.linkedKeys(byKey, root)].sort();
  assert.deepEqual(chain('w/P'), ['w/A', 'w/B', 'w/C', 'w/P']);
  assert.deepEqual(chain('w/R'), ['w/A', 'w/GONE', 'w/R'], 'a link to a card not held is in the chain');
  assert.deepEqual(chain('w/A'), ['w/A', 'w/P', 'w/R'], 'one hop: the parent and related, not their other links');
  assert.deepEqual(chain('w/B'), ['w/B', 'w/C', 'w/P'], 'blocks and the parent');
  assert.deepEqual(chain('w/C'), ['w/B', 'w/C', 'w/F', 'w/P'], 'blocked by, the parent and a follow-up');
  assert.deepEqual(chain('w/U'), ['w/U']);
  assert.deepEqual([ui.hasLinks(cards[6]), ui.hasLinks(cards[4])], [false, true]);
});

// [Force run runs one task past every hold but the limit itself](../docs/adr/2026-12-29-1400-force-run-runs-one-task-past-every-hold-but-the-limit.md)
test("a card on Force run has a bare bolt by its \"…\", which says Force run only to a reader and on hover, and its line says what it runs past or waits for", () => {
  const forced = { ...workCard, lane: 'progress', bumpable: true, forcedAt: ago(1) };
  assert.match(workLines(forced), /<button type="button" class="ghost icon card-force" data-card-force="w\/B5" data-on aria-label="Force run on · tap to turn off" title="Force run on · tap to turn off"><span class="it it-current"><span class="it-i it-bolt" aria-hidden="true"><svg[^>]*><path d="M13 2 3 14h9l-1 8 10-12h-9z"\/><\/svg><\/span><\/span><\/button><button type="button" class="ghost icon card-more"/);
  assert.match(workLines({ ...forced, bumpedAt: ago(1) }), /card-bump[^]*card-force[^]*card-more/);
  assert.doesNotMatch(workLines({ ...forced, forcedAt: null }), /card-force/);
  const line = (forceLine) => /<div class="line3 sub (force-\w+)">(.*?)<\/div>/.exec(workLines({ ...forced, forceLine }))?.slice(1);
  assert.deepEqual(line({ state: 'runs', words: 'Running past your pause' }), ['force-runs', 'Running past your pause']);
  const until = new Date(Date.now() + 3600_000).toISOString();
  assert.deepEqual(line({ state: 'limit', words: 'Force run waits', agent: 'Claude', until }), ['force-limit', `Force run waits: Claude’s usage is at 100%, <span class="force-resets">resets ${ui.heldUntilWords(until)}</span>`]);
  assert.deepEqual(line({ state: 'blocked', words: 'Force run waits: blocked until the release is out' }), ['force-blocked', 'Force run waits: blocked until the release is out']);
  assert.equal(line(null), undefined);
});

test("a card's menu holds Bump or Unbump when it can be bumped, Force run under it, and Notify me on one not Done, then Linked when it has links, with no rule above it; a card whose menu is empty has no \"…\"", () => {
  const items = (html) => [...html.matchAll(/<button type="button" role="menuitem"([^>]*)>.*?<span>([^<]+)<\/span><\/button>/g)].map((m) => [m[2], m[1].trim()]);
  const related = [{ key: 'w/B6', ref: 'ENG-2' }];
  assert.deepEqual(items(ui.cardMenu({ ...workCard, bumpable: true, related })), [
    ['Bump', 'data-card-bump="w/B5"'], ['Force run', 'data-card-force="w/B5"'], ['Notify me', 'data-card-bell="w/B5"'], ['Linked', 'data-linked="w/B5"']]);
  assert.deepEqual(items(ui.cardMenu({ ...workCard, bumpable: true, bumpedAt: ago(1), forcedAt: ago(1) })), [['Unbump', 'data-card-bump="w/B5" data-bumped'], ['Turn off Force run', 'data-card-force="w/B5" data-on'], ['Notify me', 'data-card-bell="w/B5"']]);
  assert.deepEqual(items(ui.cardMenu({ ...workCard, bumpable: false, related })).map(([label]) => label), ['Notify me', 'Linked']);
  assert.equal(ui.cardMenu({ ...workCard, lane: 'done', bumpable: false }), '', 'a Done card with no links has nothing to offer');
  assert.doesNotMatch(workLines({ ...workCard, lane: 'done', bumpable: false }), /data-card-menu/);
  assert.match(workLines({ ...workCard, lane: 'done', bumpable: false, related }), /data-card-menu="w\/B5"/);
  assert.doesNotMatch(ui.cardMenu({ ...workCard, bumpable: true, related }), /class="sep"/);
});

// docs/adr/2026-11-22-0200-a-card-carries-board-only-tags.md
test("a work card's tags all read as chips right of its ticket badge", () => {
  const head = (it) => workLines({ ...workCard, lane: 'todo', bumpable: false, ...it }).split('</div>')[1];
  assert.doesNotMatch(head({}), /tag-chip/);
  const chips = (html) => [...html.matchAll(/<span class="tag-chip" role="button" tabindex="0" data-tag-filter="[^"]*" title="([^"]*)">([^<]*)<\/span>/g)].map((m) => [m[2], m[1]]);
  assert.deepEqual(chips(head({ tags: ['phone'] })), [['phone', 'phone']]);
  assert.deepEqual(chips(head({ tags: ['phone', 'sidebar', 'perf', 'docs'] })), [['phone', 'phone'], ['sidebar', 'sidebar'], ['perf', 'perf'], ['docs', 'docs']]);
  // The chips sit after the ticket's badge and before the title.
  assert.match(head({ tags: ['phone'] }), /ENG-1<\/a>.*tag-chip.*Five/s);
  assert.match(head({ tags: ['<b>'] }), /title="&lt;b&gt;">&lt;b&gt;</);
});

// docs/adr/2026-12-02-1240-tags-and-related-to-share-one-search-add-chip.md
test("the shared row draws each chip with a × for its value, then its add chip, which becomes the field and its hits while a search is open, the first hit hot", () => {
  const row = { row: 'things', key: 'w/B5', add: 'Add thing', label: 'Add a thing', chips: [{ value: '<a>', html: 'A', name: 'thing A' }, { value: 'b', html: 'B', name: 'thing B', remove: 'Drop B' }] };
  const rest = ui.searchAddChip(row);
  const chip = (value, html, name, remove) => `<span class="add-chip" data-chip="${value}" data-name="${name}">${html}<button type="button" data-chip-remove="${value}" data-add-row="things" data-key="w/B5" aria-label="${remove}">×</button></span>`;
  // One removed that a tap still brings back: its words inert, the undo in the same button.
  const held = ui.searchAddChip({ ...row, held: (name, value) => (name === 'things' && value === 'b' ? { left: 0.25, going: false } : null) });
  assert.ok(held.startsWith(`${chip('&lt;a&gt;', 'A', 'thing A', 'Remove thing A')} <span class="add-chip leaving" data-chip="b" data-name="thing B"><span class="chip-name" inert>B</span><button type="button" data-chip-remove="b" data-add-row="things" data-key="w/B5" aria-label="Undo removing thing B"><svg class="undo-ring"`), held);
  assert.match(held, /stroke-dashoffset:75"/);
  assert.equal(rest, `${chip('&lt;a&gt;', 'A', 'thing A', 'Remove thing A')} ${chip('b', 'B', 'thing B', 'Drop B')} <button type="button" class="add-open" data-add-open="things" data-key="w/B5">+ Add thing</button>`);
  assert.equal(ui.searchAddChip({ ...row, chips: [] }), '<button type="button" class="add-open" data-add-open="things" data-key="w/B5">+ Add thing</button>');
  const hits = { hits: [{ group: 'One', value: 'x', html: 'X' }, { group: 'One', value: 'y', html: 'Y', cls: 'done' }, { group: 'Two', value: 'z', html: 'Z' }], note: 'A note.' };
  const open = ui.searchAddChip({ ...row, search: { typed: 'T-<8', hits } });
  assert.doesNotMatch(open, /data-add-open/, "the field takes the add chip's place");
  assert.match(open, /<span class="add-field"><input type="text" data-add-field="things" data-key="w\/B5" data-own-escape value="T-&lt;8" placeholder="Search"[^>]* aria-label="Add a thing"><button type="button" data-add-cancel aria-label="Close the search">×<\/button><\/span><div class="add-hits" role="listbox">/);
  assert.equal(ui.addHits(hits), '<div class="add-group">One</div><button type="button" role="option" class="add-hit hot" data-add-pick="x">X</button><button type="button" role="option" class="add-hit done" data-add-pick="y">Y</button><div class="add-group">Two</div><button type="button" role="option" class="add-hit" data-add-pick="z">Z</button><p class="add-note">A note.</p>');
});

test("the open card's Tags row lists every tag whole, its name opening its banner, each with a × that takes it off, then + Add tag", () => {
  const row = ui.tagRow({ key: 'w/B5', ref: 'B5', tags: ['phone', 'a-very-long-tag-name', '<b>'] });
  const removes = [...row.matchAll(/<span class="add-chip"[^>]*><span role="button" tabindex="0" data-tag-filter="[^"]*">([^<]*)<\/span><button type="button" data-chip-remove="([^"]*)" data-add-row="tags" data-key="w\/B5" aria-label="([^"]*)">×<\/button><\/span>/g)].map((m) => [m[1], m[2], m[3]]);
  assert.deepEqual(removes, [['phone', 'phone', 'Remove the tag phone'], ['a-very-long-tag-name', 'a-very-long-tag-name', 'Remove the tag a-very-long-tag-name'], ['&lt;b&gt;', '&lt;b&gt;', 'Remove the tag &lt;b&gt;']]);
  assert.match(row, /data-add-open="tags" data-key="w\/B5">\+ Add tag<\/button>$/);
});

// docs/adr/2026-11-25-0405-the-owner-links-and-unlinks-a-cards-related-to-by-hand.md
test("the open card's Related to row draws each link as a chip with a × that unlinks it, then + Add link", () => {
  const it = { key: 'w/B5', ref: 'B5', related: [{ key: 'w/B6', ref: 'ENG-2', lane: 'review' }, { key: 'w/B7', ref: '<b>', lane: 'done' }] };
  const row = ui.relatedRow(it);
  const chips = [...row.matchAll(/<span class="add-chip"[^>]*><a class="card-link" href="([^"]*)">([^<]*)<span class="status link-lane (\w+)"><\/span><\/a><button type="button" data-chip-remove="([^"]*)" data-add-row="related" data-key="w\/B5" aria-label="([^"]*)">×<\/button><\/span>/g)].map((m) => m.slice(1));
  assert.deepEqual(chips, [['#selectedCard=w%2FB6', 'ENG-2', 'review', 'w/B6', 'Remove the link to ENG-2'], ['#selectedCard=w%2FB7', '&lt;b&gt;', 'done', 'w/B7', 'Remove the link to &lt;b&gt;']]);
  assert.match(row, /data-add-open="related" data-key="w\/B5">\+ Add link<\/button>$/);
});

test("the Related to search matches this board's work cards by key or title, open ones first and then Done, leaving out the card itself and the cards it links", () => {
  const card = (id, title, lane = 'todo', extra = {}) => ({ kind: 'work', key: `w/${id}`, id, ref: id, title, lane, ...extra });
  const items = [card('T-801', 'Tap a link', 'progress'), card('T-822', 'Archive a tag', 'done'), card('T-803', 'Usage bars'), card('T-812', 'This card'),
    card('T-850', 'Linked already'), card('X-1', 'Mentions T-8 in its title', 'review'), { kind: 'ask', key: 'ask:1', ref: 'T-8 ask', title: 'An ask' }];
  const it = { key: 'w/T-812', ref: 'T-812', related: [{ key: 'w/T-850', ref: 'T-850' }] };
  const hits = (typed) => plain(ui.linkHits(it, items, typed).hits.map((h) => h.value));
  assert.deepEqual(hits('t-8'), ['w/T-801', 'w/T-803', 'w/X-1', 'w/T-822']);
  assert.deepEqual(hits('ARCHIVE'), ['w/T-822']);
  const found = ui.linkHits(it, items, 't-8');
  assert.deepEqual(plain(found.hits.map((h) => h.group)), ['Open', 'Open', 'Open', 'Done']);
  assert.equal(found.hits[0].html, '<span class="link-ref"><mark>T-8</mark>01<span class="status link-lane progress"></span></span><span class="add-name">Tap a link</span>');
  assert.equal(ui.linkHits(it, items, '').note, 'Type a key or title.');
  assert.equal(ui.linkHits(it, items, 'nothing like it').note, 'No card matches.');
});

test("a link's pick or × in the outbox draws on both cards at once, until the board answers; a refused one leaves the cards as the board has them", () => {
  const items = [{ key: 'w/A1', ref: 'A1', lane: 'todo', related: [{ key: 'w/C1', ref: 'C1', lane: 'done' }] }, { key: 'w/B1', ref: 'B1', lane: 'review' }, { key: 'w/C1', ref: 'C1', lane: 'done', related: [{ key: 'w/A1', ref: 'A1', lane: 'todo' }] }];
  const tap = (key, other, on, extra = {}) => ({ kind: 'card-relate', key, fields: { other, on }, ...extra });
  const keys = (drawn) => plain(drawn.map((i) => (i.related || []).map((l) => l.key)));
  assert.deepEqual(keys(ui.tapped(items, [tap('w/A1', 'w/B1', true), tap('w/A1', 'w/C1', false)])), [['w/B1'], ['w/A1'], []]);
  assert.deepEqual(plain(ui.tapped(items, [tap('w/A1', 'w/B1', true)])[0].related.at(-1)), { key: 'w/B1', ref: 'B1', lane: 'review' });
  assert.deepEqual(keys(ui.tapped(items, [tap('w/A1', 'w/B1', true, { tries: 3 })])), [['w/C1', 'w/B1'], ['w/A1'], ['w/A1']], 'a retrying one stays drawn');
  for (const left of [{ refused: 'No' }, { back: true }]) assert.deepEqual(keys(ui.tapped(items, [tap('w/A1', 'w/B1', true, left)])), [['w/C1'], [], ['w/A1']]);
  assert.equal(ui.tapped(items, [tap('w/A1', 'w/B1', true)])[0].sending, undefined, 'a link tap disables no button');
});

test("a search can name its hot hit or none, and an off hit is drawn disabled and never hot; a fault note reads red", () => {
  const hits = [{ value: 'x', html: 'X', off: true }, { value: 'y', html: 'Y' }];
  assert.equal(ui.addHits({ hits }), '<button type="button" role="option" class="add-hit" data-add-pick="x" disabled>X</button><button type="button" role="option" class="add-hit" data-add-pick="y">Y</button>');
  assert.match(ui.addHits({ hits, hot: 1 }), /class="add-hit hot" data-add-pick="y"/);
  assert.doesNotMatch(ui.addHits({ hits: hits.slice(1), hot: -1 }), /hot/);
  assert.equal(ui.addHits({ hits: [], note: 'No.', fault: true }), '<p class="add-note fault">No.</p>');
});

// docs/adr/2026-12-04-2330-the-owner-adds-and-removes-blockers-by-hand.md
test("the open card's Blocked by row draws every blocker as a chip, a card with its lane ring, an outside one linking out, then the condition, each with a ×, then + Add blocker", () => {
  const it = { key: 'w/B5', ref: 'B5', condition: 'Apple approves <build> 214', blockers: [{ key: 'w/B6', ref: 'T-6', lane: 'done' }, { key: 'o/r#12', ref: 'o/r#12', url: 'https://github.com/o/r/pull/12' }] };
  const row = ui.blockedRow(it);
  const chips = [...row.matchAll(/<span class="add-chip([^"]*)"[^>]*>(.*?)<button type="button" data-chip-remove="([^"]*)" data-add-row="blocked" data-key="w\/B5" aria-label="([^"]*)">×<\/button><\/span>/g)].map((m) => m.slice(1));
  assert.deepEqual(chips, [
    ['', '<a class="card-link" href="#selectedCard=w%2FB6">T-6<span class="status link-lane done"></span></a>', 'w/B6', 'Remove the blocker T-6'],
    [' outside', '<a class="card-link" href="https://github.com/o/r/pull/12" target="_blank" rel="noopener">o/r#12</a>', 'o/r#12', 'Remove the blocker o/r#12'],
    [' cond', '<span><span class="word">until</span> Apple approves &lt;build&gt; 214</span>', 'until Apple approves &lt;build&gt; 214', 'Clear the condition']]);
  assert.match(row, /data-add-open="blocked" data-key="w\/B5">\+ Add blocker<\/button>$/);
  assert.equal(ui.blockedRow({ key: 'w/B5', ref: 'B5', blockers: [], condition: null }), '<button type="button" class="add-open" data-add-open="blocked" data-key="w/B5">+ Add blocker</button>');
});

test("the Blocked by search groups tasks, then a typed pull request or other board's task as the board checked it, then a condition, last; Enter takes a task first, an outside one only with no task, a condition only for words that match nothing and replace nothing", () => {
  const card = (id, title, lane = 'todo', extra = {}) => ({ kind: 'work', key: `w/${id}`, id, ref: id, title, lane, blockers: [], ...extra });
  const it = card('T-1', 'This card', 'todo', { blockers: [{ key: 'w/T-2', ref: 'T-2', lane: 'todo' }] });
  const items = [it, card('T-2', 'Rate limit, blocking already'), card('T-3', 'Rate limit retries', 'progress'), card('T-4', 'Rate limit docs', 'done'),
    card('T-5', 'Rate limit waits on it', 'todo', { blockers: [{ key: 'w/T-1', ref: 'T-1' }] }), card('T-6', 'Rate limit waits through T-5', 'review', { blockers: [{ key: 'w/T-5', ref: 'T-5' }] }),
    card('T-12', 'Twelve'), { kind: 'ask', key: 'ask:1', ref: 'rate limit ask', title: 'rate limit' }];
  const asked = [];
  const answers = {};
  const search = (typed, over = {}) => ui.blockHits({ ...it, ...over }, items, typed, (ref) => { asked.push(ref); return answers[ref] ?? null; });
  const read = (typed, over) => {
    const found = search(typed, over);
    const html = ui.addHits(found);
    return { picks: [...html.matchAll(/data-add-pick="([^"]*)"/g)].map((m) => m[1]), hot: /class="add-hit[^"]* hot" data-add-pick="([^"]*)"/.exec(html)?.[1] ?? null,
      groups: [...html.matchAll(/<div class="add-group">([^<]*)<\/div>/g)].map((m) => m[1]), note: found.note || '', fault: Boolean(found.fault), html };
  };
  assert.equal(read('').note, 'Type a task, #12, owner/repo#12, another board’s route:file/T-5, or what must happen first.');
  // Tasks: its blockers, itself and the cards waiting on it, through any chain, are left out; open first, then Done.
  const tasks = read('rate limit');
  assert.deepEqual(tasks.picks, ['w/T-3', 'w/T-4', 'until rate limit']);
  assert.deepEqual([tasks.groups, tasks.hot], [['Tasks', 'Condition'], 'w/T-3']);
  assert.match(tasks.html, /Blocked until “rate limit”/);
  // A phrase that matches no task is a condition, Enter's; one word is a tap, with a note; a condition there already is replaced only by a tap.
  assert.deepEqual([read('the API ships').picks, read('the API ships').hot, read('the API ships').note], [['until the API ships'], 'until the API ships', '']);
  assert.deepEqual([read('relaese').hot, read('relaese').note], [null, 'No task matches “relaese”. Enter does nothing here: tap the row to block until that.']);
  const replace = read('the API ships', { condition: 'Apple approves' });
  assert.deepEqual([replace.hot, replace.picks], [null, ['until the API ships']]);
  assert.match(replace.html, /Replace “until Apple approves” with “until the API ships”<span class="add-sub">A task holds one condition. Tap to replace it.<\/span>/);
  // A ref is checked by the board: checking, then found or refused; it offers no condition.
  const checking = read('o/r#7');
  assert.deepEqual([checking.picks, checking.hot, checking.groups], [[''], null, ['Pull request or other board']]);
  assert.match(checking.html, /<button type="button" role="option" class="add-hit" data-add-pick="" disabled><span class="add-name"><span class="it it-current"><span class="it-i it-spinner" aria-hidden="true"><\/span><\/span>Checking o\/r#7…<\/span><\/button>/);
  answers['o/r#7'] = { name: 'o/r#7', ref: 'o/r#7', kind: 'pr', ended: null };
  assert.deepEqual([read('o/r#7').picks, read('o/r#7').hot], [['o/r#7'], 'o/r#7']);
  assert.match(read('o/r#7').html, /o\/r#7<span class="add-sub">Open pull request. Blocks until it merges or closes<\/span>/);
  answers['ios:hub/T-5'] = { name: 'ios:hub/T-5', ref: 'iOS #5', kind: 'task', route: 'ios', ended: 'done' };
  assert.match(read('ios:hub/T-5').html, /<span class="add-name">iOS #5<span class="add-sub">Task on ios, done already: it adds as a chip and blocks nothing/);
  answers['nowhere:w/A1'] = { error: 'nowhere:w/A1: no board at route nowhere' };
  assert.deepEqual([read('nowhere:w/A1').picks, read('nowhere:w/A1').note, read('nowhere:w/A1').fault], [[], 'nowhere:w/A1: no board at route nowhere', true]);
  // A lone number lists tasks, then the PR it names, and Enter takes the task.
  answers['#12'] = { name: 'o/r#12', ref: 'o/r#12', kind: 'pr', ended: 'merged' };
  const twelve = read('12');
  assert.deepEqual([twelve.picks, twelve.hot, twelve.groups], [['w/T-12', 'o/r#12'], 'w/T-12', ['Tasks', 'Pull request or other board']]);
  assert.equal(read('12', { blockers: [{ key: 'o/r#12', ref: 'o/r#12', url: 'x' }] }).note, 'o/r#12 is already on this task.');
  // A half-typed ref offers no condition.
  assert.deepEqual([read('o/r#').picks, read('o/r#').note], [[], 'Finish it as #12, owner/repo#12 or route:file/T-5.']);
  assert.deepEqual(read('ios:').picks, []);
  assert.deepEqual([...new Set(asked)], ['o/r#7', 'ios:hub/T-5', 'nowhere:w/A1', '#12']);
});

test("a blocker's or a condition's pick or × in the outbox draws on its card at once, until the board answers; a refused one leaves the card as the board has it", () => {
  const items = [{ key: 'w/A1', ref: 'A1', lane: 'todo', blockers: [{ key: 'w/C1', ref: 'C1', lane: 'done' }], condition: null }, { key: 'w/B1', ref: 'B1', lane: 'review' }];
  const tap = (fields, extra = {}) => ({ kind: 'card-block', key: 'w/A1', fields, ...extra });
  const drawn = (outbox) => plain(ui.tapped(items, outbox)[0]);
  assert.deepEqual(drawn([tap({ dep: 'w/B1', on: true }), tap({ dep: 'w/C1', on: false })]).blockers, [{ key: 'w/B1', ref: 'B1', lane: 'review' }]);
  // A PR and another board's task carry the name and link the board's check gave them.
  const [pr, task] = [{ ref: 'o/r#12', url: 'https://github.com/o/r/pull/12' }, { ref: 'iOS #5', url: '/ios/#selectedCard=hub%2FT-5' }];
  assert.deepEqual(drawn([tap({ dep: 'o/r#12', ...pr, on: true }), tap({ dep: 'ios:hub/T-5', ...task, on: true })]).blockers.slice(1), [{ key: 'o/r#12', ...pr }, { key: 'ios:hub/T-5', ...task }]);
  assert.equal(drawn([tap({ until: ' The API ships ', on: true })]).condition, 'The API ships');
  const cleared = (until, extra) => ui.tapped([{ ...items[0], condition: 'x' }], [tap({ until, on: false }, extra)])[0].condition;
  assert.deepEqual([cleared(''), cleared('x'), cleared('y'), cleared('x', { heldUntil: 1 })], [null, null, 'x', 'x'], 'a clear naming another condition leaves it, and so does one the owner can still take back');
  assert.deepEqual(drawn([tap({ dep: 'w/B1', on: true }, { refused: 'No' })]).blockers, [{ key: 'w/C1', ref: 'C1', lane: 'done' }]);
  assert.equal(drawn([tap({ dep: 'w/B1', on: true })]).sending, undefined, 'a blocker tap disables no button');
});

// docs/adr/2026-12-04-2330-the-owner-adds-and-removes-blockers-by-hand.md
test("the open card's Blocks row draws each task it blocks as a chip with a ×, then + Add task, and its search offers the open tasks it doesn't block yet and doesn't wait on", () => {
  const row = ui.blocksRow({ key: 'w/B5', ref: 'B5', blocks: [{ key: 'w/B6', ref: 'T-6', lane: 'todo' }] });
  assert.match(row, /^<span class="add-chip"[^>]*><a class="card-link" href="#selectedCard=w%2FB6">T-6<span class="status link-lane todo"><\/span><\/a><button type="button" data-chip-remove="w\/B6" data-add-row="blocks" data-key="w\/B5" aria-label="Stop blocking T-6">×<\/button><\/span> <button type="button" class="add-open" data-add-open="blocks" data-key="w\/B5">\+ Add task<\/button>$/);
  const card = (id, title, lane = 'todo', extra = {}) => ({ kind: 'work', key: `w/${id}`, id, ref: id, title, lane, blockers: [], ...extra });
  const dep = (id) => ({ blockers: [{ key: `w/${id}`, ref: id }] });
  // T-1 waits on T-2, which waits on T-3; T-9 is Done and waits on nothing, so T-8 behind it makes no circle.
  const it = card('T-1', 'This card', 'todo', { blockers: [{ key: 'w/T-2', ref: 'T-2' }, { key: 'w/T-9', ref: 'T-9' }], blocks: [{ key: 'w/T-4', ref: 'T-4' }] });
  const items = [it, card('T-2', 'Rate limit, waited on', 'progress', dep('T-3')), card('T-3', 'Rate limit, waited on through T-2'), card('T-4', 'Rate limit, blocked already'),
    card('T-5', 'Rate limit retries', 'review'), card('T-6', 'Rate limit docs', 'done'), card('T-9', 'Done already', 'done', dep('T-8')), card('T-8', 'Rate limit behind a Done one'),
    { kind: 'ask', key: 'ask:1', ref: 'rate limit ask', title: 'rate limit' }];
  const found = ui.blocksHits(it, items, 'rate limit');
  assert.deepEqual(plain(found.hits.map((h) => [h.value, h.group])), [['w/T-5', 'Tasks'], ['w/T-8', 'Tasks']]);
  assert.equal(ui.blocksHits(it, items, '').note, 'Type a key or title.');
  assert.equal(ui.blocksHits(it, items, 'docs').note, 'No task matches.');
});

test("a blocker's pick or × draws on both tasks at once: the blocked one's Blocked by and the blocker's Blocks", () => {
  const items = [{ key: 'w/A1', ref: 'A1', lane: 'todo', blockers: [], blocks: [] }, { key: 'w/B1', ref: 'B1', lane: 'review', blockers: [{ key: 'w/C1', ref: 'C1', lane: 'done' }], blocks: [] },
    { key: 'w/C1', ref: 'C1', lane: 'done', blockers: [], blocks: [{ key: 'w/B1', ref: 'B1', lane: 'review' }] }];
  const tap = (dep, on, extra = {}) => ({ kind: 'card-block', key: 'w/B1', fields: { dep, on }, ...extra });
  const blocks = (outbox) => plain(ui.tapped(items, outbox).map((i) => i.blocks.map((l) => l.key)));
  assert.deepEqual(blocks([tap('w/A1', true), tap('w/C1', false)]), [['w/B1'], [], []]);
  assert.deepEqual(plain(ui.tapped(items, [tap('w/A1', true)])[0].blocks), [{ key: 'w/B1', ref: 'B1', lane: 'review' }]);
  assert.deepEqual(blocks([tap('w/A1', true, { refused: 'No' })]), [[], [], ['w/B1']]);
});

test("the Tags search offers the board's tags holding the words typed, most used first with their counts as numbers, leaving out the card's own, then New tag for a name no tag has", () => {
  const board = [{ kind: 'work', tags: ['phone', 'perf'] }, { kind: 'work', tags: ['phone'] }, { kind: 'work', tags: ['docs', 'Phone'] }, { kind: 'ask' }];
  assert.deepEqual(plain(ui.boardTags(board)), [{ name: 'phone', count: 3 }, { name: 'docs', count: 1 }, { name: 'perf', count: 1 }]);
  const it = { key: 'w/B5', tags: ['Perf'] };
  const found = (typed, tags = ui.boardTags(board)) => ui.tagHits(it, tags, typed);
  const values = (typed) => plain(found(typed).hits.map((h) => h.value));
  assert.deepEqual(values(''), ['phone', 'docs'], "the card's own tag, in any case, is its chip");
  assert.equal(found('PH').hits[0].html, '<span class="add-name"><mark>ph</mark>one</span><span class="add-count">3</span>', 'a number only');
  assert.deepEqual(values('phone'), ['phone'], 'a typed name a tag has, in any case, is that tag');
  assert.deepEqual(values('  dark   mode '), ['dark mode']);
  assert.match(found('dark mode').hits[0].html, /New tag “dark mode”/);
  assert.deepEqual(values('o'), ['phone', 'docs', 'o'], 'New tag comes last');
  const close = [{ name: 'phones', count: 5 }, { name: 'phone-ui', count: 4 }, { name: 'Phone', count: 1 }];
  assert.deepEqual(plain(found(' phone', close).hits.map((h) => h.value)), ['Phone', 'phones', 'phone-ui'], 'the name typed, in any case, is first');
  assert.deepEqual([values('perf'), found('perf').note], [[], 'Already on this card.']);
  assert.equal(found('', []).note, 'No tags on this board yet: type one.');
  assert.equal(found('', [{ name: 'perf', count: 1 }]).note, 'No more tags.');
  assert.deepEqual([values('a,b'), found('a,b').note], [[], 'A tag takes no comma.']);
  assert.deepEqual([values('x'.repeat(49)), found('x'.repeat(49)).note], [[], 'A tag is 48 characters at most.']);
});

test("the Tags search offers no archived tag: its whole name typed makes one Archived row and no New tag, whether a card carries it or not", () => {
  const board = [{ kind: 'work', tags: ['phone', 'perf'] }, { kind: 'work', tags: ['phone'] }];
  const tags = ui.boardTags(board, ['Perf', 'old']);
  assert.deepEqual(plain(tags), [{ name: 'phone', count: 2 }, { name: 'perf', count: 1, archived: true }, { name: 'old', count: 0, archived: true }]);
  const found = (typed, it = { key: 'w/B5', tags: [] }) => ui.tagHits(it, tags, typed);
  assert.deepEqual(plain(found('').hits.map((h) => h.value)), ['phone']);
  assert.deepEqual(plain(found('per').hits.map((h) => h.value)), ['per'], 'part of an archived name is a new name');
  for (const it of [{ key: 'w/B5', tags: [] }, { key: 'w/B5', tags: ['old'] }]) {
    const { hits } = found('OLD', it);
    assert.deepEqual(plain(hits.map((h) => h.value)), ['old']);
    assert.match(hits[0].html, /<span class="add-name">.*old.*<\/span><span class="add-count">Archived<\/span>/);
  }
  assert.equal(ui.tagHits({ key: 'w/B5', tags: [] }, ui.boardTags([], ['old']), '').note, 'No tags on this board yet: type one.');
});

test("a tag chip on line 1 shows its whole name, and line 1 wraps rather than cutting it", () => {
  const css = boardCss;
  const rule = css.match(/\.line1 \.tag-chip \{([^}]*)\}/)[1];
  assert.doesNotMatch(rule, /max-width: 11ch|text-overflow|overflow: hidden|nowrap/);
  assert.match(rule, /max-width:\s*100%/);
});

test("a card's chip for an archived tag is greyed", () => {
  const chips = ui.tagChips({ tags: ['phone', 'perf'], archivedTags: ['perf'] });
  assert.match(chips, /<span class="tag-chip"[^>]* title="phone">/);
  assert.match(chips, /<span class="tag-chip archived"[^>]* title="perf">/);
});

test("a tag pick in the outbox draws on its card at once, put on or taken off, until the board answers; a refused one leaves the card as the board has it", () => {
  const items = [{ key: 'w/A1', tags: ['phone'] }, { key: 'w/B1' }];
  const tap = (key, tag, on, extra = {}) => ({ kind: 'card-tag', key, fields: { tag, on }, ...extra });
  const drawn = ui.tapped(items, [tap('w/A1', 'perf', true), tap('w/A1', 'PHONE', false), tap('w/B1', 'docs', true), tap('w/B1', 'x', true, { refused: 'No' })]);
  assert.deepEqual(plain(drawn.map((i) => i.tags)), [['perf'], ['docs']]);
  assert.equal(drawn[0].sending, undefined, 'a tag pick disables no button');
});

// [A card adds extra reviewers from the hub's list](../docs/adr/2026-12-18-1245-a-card-adds-extra-reviewers-from-the-hubs-list.md)
test("an extra reviewer's pick or × in the outbox draws on its card at once, disabling nothing; a refused one leaves the card as the board has it", () => {
  const zoe = { id: 'rzoe', name: 'Zoe' };
  const items = [{ key: 'w/A1', reviewers: ['Ann', 'Zoe'], extraReviewers: [zoe] }, { key: 'w/B1', reviewers: [], extraReviewers: [] }, { key: 'w/C1', reviewers: [], extraReviewers: [] }];
  const tap = (key, on, extra = {}) => ({ kind: 'card-reviewer', key, fields: { reviewer: 'rzoe', name: 'Zoe', on }, ...extra });
  const drawn = ui.tapped(items, [tap('w/A1', false), tap('w/B1', true), tap('w/C1', true, { refused: 'No' })]);
  assert.deepEqual(plain(drawn.map((i) => [i.reviewers, i.extraReviewers])), [[['Ann'], []], [['Zoe'], [zoe]], [[], []]]);
  assert.equal(drawn[0].sending, undefined);
});

// [A bell pushes every change on its task, and little else pushes](../docs/adr/2026-12-20-2050-a-bell-pushes-every-change-on-its-task-and-little-else-pushes.md)
test("a card with a bell or a reminder draws a lit bell on its row before the \"…\", a reminder's labelled with its one event, and its menu reads Stop notifying me", () => {
  const actions = (it) => workLines({ ...workCard, bumpable: false, ...it }).split('<div class="line1')[0];
  assert.doesNotMatch(actions({}), /card-bell/, 'no bell or reminder, no lit bell');
  const bell = actions({ bell: true });
  assert.match(bell, /<button type="button" class="ghost icon card-bell" data-card-bell="w\/B5" data-on aria-label="Bell on · tap to cancel" title="Bell on · tap to cancel"><span class="it it-current"><span class="it-i it-bell"/);
  assert.match(bell, /card-bell[^]*data-card-menu/, 'the bell sits before the "…"');
  assert.doesNotMatch(bell, /card-bell-label/, "the owner's bell, which waits on no one event, has no label");
  assert.doesNotMatch(actions({ bell: true, remindWhen: 'done' }), /card-bell-label/, 'nor a bell with a reminder beside it');
  assert.match(actions({ remindWhen: 'done' }), /title="Bell on · when it&#39;s done · tap to cancel">.*<span class="card-bell-label">when it&#39;s done<\/span><\/button>/);
  assert.match(actions({ remindWhen: 'needs-you' }), /<span class="card-bell-label">when it needs you<\/span>/);
  for (const on of [{ bell: true }, { remindWhen: 'done' }]) {
    assert.match(ui.cardMenu({ ...workCard, bumpable: false, ...on }), /<button type="button" role="menuitemcheckbox" aria-checked="true" data-card-bell="w\/B5" data-on>.*<span>Stop notifying me<\/span><\/button>/);
  }
});

test("a bell in the outbox draws its card's bell lit at once when put on and keeps it until the board answers when taken off", () => {
  const items = [{ ...workCard, bell: false, remindWhen: null }, { ...workCard, key: 'w/B6', bell: false, remindWhen: 'done' }];
  const lit = (list) => list.map((i) => [i.bell, i.remindWhen, i.trying?.bell?.off]);
  const drawn = ui.tapped(items, [{ key: 'w/B5', kind: 'card-bell', fields: { on: true } }, { key: 'w/B6', kind: 'card-bell', fields: { on: false } }]);
  assert.deepEqual(lit(drawn), [[true, null, false], [false, null, true]]);
  assert.deepEqual(lit(ui.tapped(items, [{ key: 'w/B5', kind: 'card-bell', fields: { on: true }, refused: 'No' }])), [[false, null, undefined], [false, 'done', undefined]], 'a refused bell draws the board as it is');
});

// [A tap moves its task at once and pulses until it's saved](../docs/adr/2026-12-26-1130-a-tap-moves-its-task-at-once-and-pulses-until-its-saved.md)
test("each tap in the outbox marks the one thing it is on, saying sending or not sent, retrying and what a tap on it does; a refused one or none marks nothing", () => {
  const pr = (number, status) => ({ url: `https://github.com/o/r/pull/${number}`, number, status, state: 'OPEN', checks: { state: 'pass' } });
  const withPR = { lane: 'review', prs: [pr(1, 'open'), pr(2, 'open'), pr(3, 'merged')], pr: pr(1, 'open') };
  const zoe = { id: 'rz', name: 'Zoe' };
  const reviewed = { reviewers: [], extraReviewers: [], review: {}, pr: null, prs: [] };
  const reviewer = (on) => ({ kind: 'card-reviewer', fields: { reviewer: 'rz', name: 'Zoe', on } });
  const tag = (on) => ({ kind: 'card-tag', fields: { tag: 'ui', on } });
  const bell = (on) => ({ kind: 'card-bell', fields: { on } });
  const force = (on) => ({ kind: 'card-force', fields: { on } });
  const NOW = '. Tap to try now';
  // Each: the card, the tap, what is marked, its words, and what a tap on it does while it sends and while it retries.
  /** @type {[string, object, object, string[], string, string, string][]} */
  const rows = [
    ['Done', {}, { kind: 'card-done' }, ['status done trying'], 'Done', '', NOW],
    ['Reopen', { lane: 'done' }, { kind: 'card-reopen' }, ['status review trying'], 'Reopen', '', NOW],
    ['Start', {}, { intent: 'build' }, ['status todo trying'], 'Start', '', NOW],
    ['Cancel', { staging: true }, { kind: 'card-cancel' }, ['status todo trying'], 'Cancel', '', NOW],
    ['Block', {}, { kind: 'card-hold', fields: { hold: true } }, ['status todo trying'], 'Block', '', NOW],
    ['Unblock', { ownerBlock: { until: null } }, { kind: 'card-hold', fields: { hold: false } }, ['status todo trying'], 'Unblock', '', NOW],
    ['a reviewer with no PR', reviewed, reviewer(true), ['status todo trying'], 'Reviewer Zoe added', '', NOW],
    ['a reviewer', { ...reviewed, ...withPR }, reviewer(true), ['chip tone-quiet trying'], 'Reviewer Zoe added', '', NOW],
    ['a reviewer off', { ...withPR, reviewers: ['Zoe'], extraReviewers: [zoe], review: {} }, reviewer(false), ['chip tone-quiet trying off'], 'Reviewer Zoe removed', '', NOW],
    ['a tag', {}, tag(true), ['tag-chip trying'], 'Tag ui added', '', NOW],
    ['a tag off', { tags: ['ui'] }, tag(false), ['tag-chip trying off'], 'Tag ui removed', '', NOW],
    ['Bump', { bumpable: true }, { kind: 'card-bump' }, ['ghost icon card-bump trying'], 'Bump', '. Tap to take it off', '. Tap to take it off'],
    ['Unbump', { bumpable: true, bumpedAt: ago(1) }, { kind: 'card-unbump' }, ['ghost icon card-bump trying off'], 'Unbump', '. Tap to bump again', '. Tap to bump again'],
    ['Force run', { bumpable: true }, force(true), ['ghost icon card-force trying'], 'Force run', '. Tap to turn it off', '. Tap to turn it off'],
    ['Force run off', { bumpable: true, forcedAt: ago(1) }, force(false), ['ghost icon card-force trying off'], 'Turn off Force run', '. Tap to keep it on', '. Tap to keep it on'],
    ['Notify me', {}, bell(true), ['ghost icon card-bell trying'], 'Notify me', '. Tap to take it off', '. Tap to take it off'],
    ['bell off', { bell: true }, bell(false), ['ghost icon card-bell trying off'], 'Stop notifying me', '. Tap to keep notifying', '. Tap to keep notifying'],
    ['reminder off', { remindWhen: 'done' }, bell(false), ['ghost icon card-bell trying off'], 'Stop notifying me', '. Tap to keep notifying', '. Tap to keep notifying'],
    ['Merge', withPR, { kind: 'card-merge' }, ['chip tone-ready trying', 'chip tone-ready trying'], 'Merge', '', NOW],
  ];
  for (const [name, extra, tap, marked, words, sends, retries] of rows) {
    const marks = (m) => {
      const [it] = ui.tapped([{ ...workCard, lane: 'todo', ...extra }], m ? [{ key: 'w/B5', sendId: 's1', ts: ago(0), fields: {}, ...m }] : []);
      return [...(ui.laneIcon(it) + workLines(it)).matchAll(/<[^>]*class="([^"]*\btrying\b[^"]*)"[^>]*>/g)].map(([el, cls]) => ({ cls, label: /aria-label="([^"]*)"/.exec(el)[1], tries: /data-try="s1"/.test(el), sendId: /data-send="s1"/.test(el) }));
    };
    const saving = marks(tap);
    assert.deepEqual(saving.map((m) => m.cls), marked, `${name}: sending`);
    for (const m of saving) assert.deepEqual([m.label.replace(/^r#\d: [^.]*\. /, ''), m.tries, m.sendId], [`${words}: sending${sends}`, false, true], name);
    const retrying = marks({ ...tap, tries: 2 });
    assert.deepEqual(retrying.map((m) => m.cls), marked.map((cls) => cls.replace('trying', 'trying retrying')), `${name}: retrying`);
    for (const m of retrying) assert.deepEqual([m.label.replace(/^r#\d: [^.]*\. /, ''), m.tries], [`${words}: not sent, retrying${retries}`, retries === NOW], name);
    assert.deepEqual([marks({ ...tap, refused: 'No' }), marks()], [[], []], `${name}: refused, and no tap`);
  }
  const [off] = ui.tapped([{ ...workCard, remindWhen: 'done' }], [{ key: 'w/B5', sendId: 's1', kind: 'card-bell', fields: { on: false } }]);
  assert.match(workLines(off), /<span class="card-bell-label">when it&#39;s done<\/span>/, "a reminder's label stays with its bell");
  assert.match(ui.cardMenu(off), /data-card-bell="w\/B5">.*Notify me/, "the menu's item puts it back");
});

test("a refused tap says why on its card, beside its status line, with an X, and its card draws as the board has it", () => {
  const [it] = ui.tapped([workCard], [{ key: 'w/B5', sendId: 's1', kind: 'card-tag', fields: { tag: 'ui', on: true }, refused: 'No <tags>.' }, { key: 'w/B5', sendId: 's2', kind: 'card-done', refused: 'It moved on.' }]);
  assert.deepEqual([it.lane, it.trying], [workCard.lane, undefined]);
  const html = workLines(it);
  assert.match(html, /<div class="line3 sub refused" data-send="s1">Tag not added: No &lt;tags&gt;\.<button [^>]*data-unsend="s1"/);
  assert.match(html, /<div class="line3 sub refused" data-send="s2">Not done: It moved on\./);
});

test("of two taps on a card, one retrying and one saving, each keeps its own mark; a later tap of the same state waits behind the retrying one's", () => {
  const tap = (sendId, kind, extra = {}) => ({ key: 'w/B5', sendId, kind, ts: ago(0), fields: { hold: true }, ...extra });
  const states = (list) => Object.fromEntries(Object.entries(ui.tapped([{ ...workCard, bumpable: true }], list)[0].trying).map(([at, m]) => [at, [m.sendId, m.state]]));
  assert.deepEqual(states([tap('s1', 'card-bump', { tries: 1 }), tap('s2', 'card-hold')]), { bump: ['s1', 'retrying'], state: ['s2', 'sending'] });
  assert.deepEqual(states([tap('s1', 'card-hold', { tries: 1 }), tap('s2', 'card-done')]), { state: ['s1', 'retrying'] });
});

test("a menu drawn while the board is narrowed to the card's chain marks the matching Linked item on, whose tap ends it", () => {
  const related = [{ key: 'w/B6', ref: 'ENG-2' }];
  const html = ui.cardMenu({ ...workCard, bumpable: false, related }, { key: 'w/B5' });
  assert.match(html, /<button type="button" role="menuitemcheckbox" aria-checked="true" data-linked="w\/B5" data-on>/);
  assert.doesNotMatch(ui.cardMenu({ ...workCard, bumpable: false, related }, { key: 'w/B6' }), /aria-checked/);
});

test("a card waiting on its owner step reads its code check under the Next, or in red above it that the check can't run", () => {
  const step = 'Publish kickflip to npm';
  const close = { kind: 'close', url: '#selectedCard=w%2FB5&reply', label: step, step };
  const waiting = { ...workCard, lane: 'review', waitsOn: 'owner', next: step, action: close, bumpable: false };
  const checked = (check) => ({ ...waiting, action: { ...close, check } });
  assert.deepEqual(lines(workLines(checked({ words: 'kickflip@0.3.* on npm', broken: null }))).slice(0, 3), ['ENG-1 Five', `Next: ${step}`, 'Checks: kickflip@0.3.* on npm']);
  assert.deepEqual(lines(workLines(checked({ words: 'kickflip@0.3.* on npm', broken: 'npm view failed: <E404>' }))).slice(0, 3),
    ['ENG-1 Five', "Check can't run: npm view failed: <E404>", `Next: ${step}`]);
  assert.match(workLines(checked({ words: 'x', broken: '<b>' })), /<div class="line3 sub refused">Check can&#39;t run: &lt;b&gt;<\/div>/);
  assert.doesNotMatch(workLines(waiting), /Checks:|Check can/);
});

// docs/adr/2026-11-18-0200-a-release-card-waits-in-in-review-until-its-release-is-published.md
test("a release card reads publishing in orange, published in green with Done as a check icon, or its failure in red, each linking the run", () => {
  const url = 'https://github.com/o/r/actions/runs/5';
  const card = (release, more = {}) => workLines({ ...workCard, lane: 'review', waitsOn: null, next: null, bumpable: true, release: { version: '0.19.1', url, failure: null, since: ago(1), ...release }, ...more });
  const publishing = card({ state: 'publishing', url: null });
  assert.deepEqual(lines(publishing).slice(0, 2), ['ENG-1 Five', 'publishing v0.19.1 (1h)']);
  assert.match(publishing, /<div class="line3 sub agent release"><span[^]*?publishing v0\.19\.1 \(1h\)<\/span><\/div>/);
  assert.match(card({ state: 'publishing' }), new RegExp(`<a href="${url}" target="_blank" rel="noopener"><span [^>]+><span class="it [^]*?publishing v0\\.19\\.1 \\(1h\\)</span> `));
  const published = card({ state: 'published' }, { waitsOn: 'owner', next: 'Tap Done', action: { kind: 'close', url: '#selectedCard=w%2FB5&reply', label: 'Tap Done' }, bumpable: false });
  assert.deepEqual(lines(published).slice(0, 3), ['ENG-1 Five', 'Next: Tap Done', 'published 0.19.1']);
  assert.match(published, /<div class="line3 sub release-published"><a href=/);
  assert.match(published, /class="ghost icon owner-done" data-confirm="finish" data-key="w\/B5" aria-label="Done" title="Done: published 0\.19\.1"/);
  const failed = card({ state: 'failed', failure: 'a <test> (a.test.mjs:9)' });
  assert.deepEqual(lines(failed).slice(0, 2), ['ENG-1 Five', 'release v0.19.1 failed: a <test> (a.test.mjs:9) (1h)']);
  assert.match(failed, /<div class="line3 sub refused release"><a href=[^>]+><span [^>]+>release v0\.19\.1 failed: a &lt;test&gt;/);
  assert.doesNotMatch(failed, /owner-done/);
  assert.doesNotMatch(workLines(workCard), /release/);
});

// docs/adr/2026-11-05-0200-a-tap-spins-until-the-board-shows-its-change.md
test('pending.within resolves with its work, or after 60 seconds runs its late callback and resolves, so a spinner rests either way', async () => {
  const timers = [];
  context.setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
  context.clearTimeout = (id) => { if (timers[id - 1]) timers[id - 1].fn = null; };
  let late = 0;
  assert.equal(await ui.pending.within(Promise.resolve('done'), () => { late += 1; }), 'done');
  assert.deepEqual([timers.at(-1).ms, timers.at(-1).fn, late], [60000, null, 0], 'the work settled first, so the timer is cancelled');
  const waiting = ui.pending.within(new Promise(() => {}), () => { late += 1; });
  timers.at(-1).fn();
  assert.equal(await waiting, undefined);
  assert.equal(late, 1);
  Object.assign(context, { setTimeout, clearTimeout });
});

test('pending.within settles with its work, and past 60 seconds runs onLate and resolves', async () => {
  const timers = [];
  context.setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
  context.clearTimeout = (id) => { timers[id - 1].fn = null; };
  let late = 0;
  const done = await ui.pending.within(Promise.resolve('ok'), () => { late += 1; });
  assert.deepEqual([done, late, timers.at(-1).ms, timers.at(-1).fn], ['ok', 0, 60000, null]);
  await assert.rejects(ui.pending.within(Promise.reject(new Error('refused')), () => { late += 1; }), /refused/);
  assert.equal(timers.at(-1).fn, null);
  const never = ui.pending.within(new Promise(() => {}), () => { late += 1; });
  timers.at(-1).fn();
  assert.equal(await never, undefined);
  assert.equal(late, 1);
  Object.assign(context, { setTimeout, clearTimeout });
});

test("an owner line with a by is named by it, the owner's own stays You", () => {
  const html = ui.threadMessages([
    { ts: ago(2), who: 'love', via: 'site', kind: 'item-message', text: 'Per key', by: 'Dana <R>', files: [] },
    { ts: ago(1), who: 'love', via: 'site', kind: 'item-message', text: 'Agreed', files: [] },
  ]);
  assert.match(html, /<div class="who">Dana &lt;R&gt;<\/div>/);
  assert.match(html, /<div class="who">You<\/div>/);
});

test('a ↗ written in a question, its context and its options draws as the arrow icon, never the character', () => {
  const q = { ...question, question: 'See Notes ↗ first?', context: 'Open option A↗︎ for more', options: [{ id: 'A', label: 'Notes ↗', detail: 'Open option B ↗' }, { id: 'B', label: 'Drop' }] };
  const html = ui.questionCard(q);
  assert.doesNotMatch(html, /[↗︎]/);
  assert.equal(html.split('class="link-arrow"').length - 1, 4);
});

test("a Todo thread message's footer leads with an icon for Start, a Reply's has none, and a bare Start's line with Start's", () => {
  const html = ui.threadMessages([
    { ts: ago(2), who: 'love', via: 'site', kind: 'item-message', text: 'hello', eventId: 'm1', state: 'waiting', files: [] },
    { ts: ago(1), who: 'love', via: 'site', kind: 'item-message', text: 'go', status: 'Start', eventId: 'm2', state: 'waiting', files: [] },
    { ts: ago(0.5), who: 'claude', kind: 'command', command: 'staged', request: true, mark: 'Marked as staged', text: 'Marked as staged', tone: 'orange' },
  ]);
  assert.equal(html.split('class="foot-status"').length - 1, 1);
  assert.match(ui.MARK_ICONS.Start, /^<span class="it it-current"><span class="it-i it-code"/);
  assert.ok(html.includes(`<span class="foot-status"><span class="mark" aria-hidden="true">${ui.MARK_ICONS.Start}</span>Start</span>`));
  assert.equal(ui.MARK_ICONS['Marked as staged'], ui.MARK_ICONS.Start);
  assert.equal(ui.MARK_ICONS['Implementation requested'], ui.MARK_ICONS['Marked as staged']);
  assert.ok(html.includes(`<div class="msg status-line request tone-orange"><span class="mark" aria-hidden="true">${ui.MARK_ICONS.Start}</span>Marked as staged`));
});

test('a ↗ in a card title, a card details line, a thread line and a question draws as the arrow icon, never the character', () => {
  const card = workLines({ key: 'w/A1', ref: 'A1', title: 'Fix ↗ link', next: 'Open ↗', lane: 'todo' });
  const thread = ui.threadMessages([{ ts: ago(1), who: 'claude', kind: 'agent', text: 'Started ↗', finished: false }]);
  const asked = ui.questionCard({ ...question, question: 'See Notes ↗ first?' });
  for (const html of [card, thread, asked]) {
    assert.doesNotMatch(html, /↗/);
    assert.match(html, /class="link-arrow"/);
  }
});

// docs/adr/2026-11-05-1921-a-visual-is-a-page-an-agent-draws-for-a-thread.md
test("a bare visual request is a request line led by the image mark, and the agent's page a plain link line that opens it full page", () => {
  const html = ui.threadMessages([
    { ts: ago(2), who: 'love', via: 'site', kind: 'visual-request', request: true, text: 'Visual requested', eventId: 'v1', state: 'waiting', files: [] },
    { ts: ago(1), who: 'claude', kind: 'visual', text: 'How a land <moves>', link: 'visuals/A1/how-a-land-moves.html' },
  ]);
  // The waiting request draws last, under the page.
  const [page, request] = html.split(/(?=<div class="msg )/);
  assert.match(request, /^<div class="msg status-line request">/);
  assert.ok(request.includes(ui.MARK_ICONS['Visual requested']), 'led by the image mark');
  assert.notEqual(ui.MARK_ICONS['Visual requested'], ui.MARK_ICONS.Start);
  // docs/adr/2026-12-09-0341-visuals-are-visuals-again-and-publish-goes.md
  for (const old of ['Artifact requested', 'Artifact started']) assert.equal(ui.MARK_ICONS[old], ui.MARK_ICONS['Visual requested'], `a stored "${old}" line keeps the image mark`);
  assert.match(page, /^<div class="msg status-line link visual">/);
  assert.match(page, /<a href="visuals\/A1\/how-a-land-moves\.html">How a land &lt;moves&gt;/);
  assert.doesNotMatch(html, /target="_blank"|class="who"/);
});

// docs/adr/2026-11-08-0900-ready-and-staging-moves-are-bare-status-lines.md
test('a "Marked as staged" line is a bare orange status line and a "Marked as ready" line is the same in green', () => {
  const line = (command, text, tone) => ({ ts: ago(1), who: 'claude', kind: 'command', command, request: true, mark: text, text, tone });
  const html = ui.threadMessages([line('staged', 'Marked as staged', 'orange'), line('readied', 'Marked as ready', 'green')]);
  assert.deepEqual([...html.matchAll(/<div class="msg status-line ([^"]*)">/g)].map((m) => m[1]), ['request tone-orange', 'request tone-green'], 'bare status lines, each in its own tone');
  for (const words of ['Marked as staged', 'Marked as ready']) assert.ok(html.includes(ui.MARK_ICONS[words]), words);
  assert.doesNotMatch(html, /class="who"/);
});

// A ticket line links its ticket to its issue; any other mention of the same ref links to the card.
test('a ticket line links its ticket to the upstream issue, and a plain ref in a message still links to the card', () => {
  const links = ui.linkContext([{ key: 'hub/T-1', id: 'T-1', ref: '#1243', lane: 'todo', title: 'x' }], 'hub/T-1');
  const closed = ui.threadMessages([{ ts: ago(1), who: 'claude', kind: 'hub', line: 'ticket-closed', mark: 'Marked done', tone: 'green', text: 'Closed #1243 on GitHub', ticket: { id: '#1243', url: 'https://github.com/o/r/issues/1243' }, fault: false }], links);
  assert.match(closed, /Closed <a [^>]*href="https:\/\/github.com\/o\/r\/issues\/1243"[^>]*>#1243<\/a> on GitHub/);
  assert.ok(!closed.includes('selectedCard'));
  const plain = ui.threadMessages([{ ts: ago(1), who: 'claude', kind: 'hub', line: 'ticket-closed', mark: 'Marked done', tone: 'green', text: 'Closed #1243 on GitHub', fault: false }], links);
  assert.ok(plain.includes('selectedCard'));
});

// docs/adr/2026-12-08-0741-the-page-draws-stored-refs-short-on-the-boards-repo.md
test('a ticket line with stored refs draws its placeholder as the ticket link, whole words around it', () => {
  const stored = { ts: ago(1), who: 'claude', kind: 'hub', line: 'ticket-made', mark: 'Created ticket', tone: 'blue', text: 'Created ticket {ref1} on GitHub', refs: [{ type: 'issue', project: 'o/r', id: 1567 }], ticket: { id: 'o/r#1567', url: 'https://github.com/o/r/issues/1567' }, fault: false };
  const made = ui.threadMessages([stored], { ...ui.linkContext([], null), repo: 'o/r' });
  assert.match(made, /Created ticket <a [^>]*href="https:\/\/github.com\/o\/r\/issues\/1567"[^>]*>#1567<\/a> on GitHub/);
  assert.doesNotMatch(made, /\{ref1\}|GitHu<|\}/);
});

// Every Created line is blue (--accent); Related to and Unrelated from stay gray.
test('a Created ticket, a Created from and a ticket-made line are blue; a Related to line is gray', () => {
  const link = (command, words) => ({ ts: ago(1), who: 'claude', kind: 'command', command, request: true, mark: words, text: `${words} #12: Tidy`, link: '#selectedCard=w%2FA2', card: 'w/A2', tone: command === 'related' ? 'grey' : 'blue' });
  const html = ui.threadMessages([link('created', 'Created ticket'), link('created-from', 'Created from'), link('related', 'Related to')]);
  assert.equal(html.match(/msg status-line request tone-blue/g).length, 2);
  assert.equal(html.match(/<div class="msg status-line request">/g).length, 1);
  const made = ui.threadMessages([{ ts: ago(1), who: 'claude', kind: 'hub', line: 'ticket-made', mark: 'Created ticket', text: 'Created ticket #5', fault: false, tone: 'blue' }]);
  assert.match(made, /class="msg status-line request hub tone-blue"/);
  // docs/adr/2026-11-12-2345-a-haiku-router-files-each-incoming-request-on-a-board.md: the router's line is info the owner reads.
  const routed = ui.threadMessages([{ ts: ago(1), who: 'claude', kind: 'hub', line: 'ask-routed', mark: 'ask-link', text: 'Routed here from Slack: the shop', link: 'https://slack.com/x', fault: false, tone: 'blue' }]);
  assert.match(routed, /class="msg status-line request hub tone-blue"><span class="mark" aria-hidden="true"><span class="it it-current"><span class="it-i it-arrow"[^]*<a href="https:\/\/slack.com\/x">Routed here from Slack: the shop<\/a>/);
});

// docs/adr/2026-11-12-2000-a-status-line-has-one-tone-for-its-icon-words-and-link.md
test('a status line draws icon, words and link in one tone; Created gets its own plus icon', () => {
  assert.equal(ui.MARK_ICONS['Created ticket'], ui.MARK_ICONS['Created from']);
  assert.notEqual(ui.MARK_ICONS['Created ticket'], ui.MARK_ICONS['Related to']);
  assert.match(ui.MARK_ICONS['Created ticket'], /<rect x="3" y="3" width="18" height="18" rx="2"\/>/);
  const card = (command, mark, tone) => ({ ts: ago(1), who: 'claude', kind: 'command', command, request: true, mark, text: `${mark} #12: Tidy`, link: '#selectedCard=w%2FA2', card: 'w/A2', tone });
  const tone = (html) => html.match(/class="msg status-line ([^"]*)"/)[1];
  assert.equal(tone(ui.threadMessages([card('created', 'Created ticket', 'blue')])), 'request tone-blue');
  assert.equal(tone(ui.threadMessages([card('related', 'Related to', 'grey')])), 'request');
  // Filed reads like Created ticket in blue, with the arrow Filed from has.
  assert.equal(tone(ui.threadMessages([card('filed', 'Filed', 'blue')])), 'request tone-blue');
  assert.equal(ui.MARK_ICONS.Filed, ui.MARK_ICONS['ask-link']);
  assert.match(ui.threadMessages([{ ts: ago(1), who: 'claude', kind: 'hub', line: 'asked-from', mark: 'ask-link', words: 'From', after: "'s builder", card: 'w/A2', text: "From #12's builder", link: '#selectedCard=w%2FA2', tone: 'blue' }]), /From <a href="#selectedCard=w%2FA2">A2<\/a>&#39;s builder/);
  const hub = (extra) => ({ ts: ago(1), who: 'claude', kind: 'hub', text: 'x', mark: 'Fault', ...extra });
  assert.equal(tone(ui.threadMessages([hub({ tone: 'red', link: '#a' })])), 'request hub tone-red');
  assert.equal(tone(ui.threadMessages([hub({ line: 'ticket-made', mark: 'Created ticket', tone: 'blue' })])), 'request hub tone-blue');
  assert.ok(ui.threadMessages([hub({ line: 'ticket-made', mark: 'Created ticket' })]).includes(ui.MARK_ICONS['Created ticket']));
});

// docs/adr/2026-11-07-0600-every-thread-status-line-carries-an-icon.md
test('every kind of thread status or system line leads with an icon, so a new kind cannot ship without one', async () => {
  const { ACTION_LABELS, INTENT_LABELS, COMMANDS, ANSWERS_SUBMITTED } = await import('./domain.mjs');
  // Each word domain.mjs puts on a request line or a message footer has an icon: every command key's among them.
  const words = [...Object.values(ACTION_LABELS).filter((w) => w !== ACTION_LABELS['mark-ready']), ...Object.values(INTENT_LABELS), ...Object.values(COMMANDS), ANSWERS_SUBMITTED];
  for (const w of words) assert.match(ui.MARK_ICONS[w] || '', /class="it-i it-[a-z-]+"[^>]*><svg/, `${w} has an icon`);
  // Each system line kind renders a mark holding an icon, or the dot of a builder or agent that is running.
  const sample = { ts: ago(1), who: 'claude', text: 'x', link: '#selectedCard=a', calls: ['c'], verified: null };
  for (const kind of ui.SYSTEM_KINDS) {
    const html = ui.threadMessages([{ ...sample, kind, ...(kind === 'command' ? { command: 'hold', mark: COMMANDS.hold, text: 'Held until Fri', request: true } : {}), ...(kind === 'hub' ? { mark: 'Held' } : {}), ...(kind === 'ask-link' ? { words: 'Became', card: 'w/a' } : {}) }]);
    assert.match(html, /<span class="mark" aria-hidden="true"><span class="it it-current"><span class="it-i it-[a-z-]+"/, `${kind} line has a mark`);
  }
  // A request line with no icon for its words renders an empty mark, which this catches.
  for (const text of words.filter((w) => !INTENT_LABELS.reply || w !== INTENT_LABELS.reply)) {
    const html = ui.threadMessages([{ ts: ago(1), who: 'love', kind: 'grill-more', request: true, text }]);
    assert.match(html, /<span class="mark" aria-hidden="true"><span class="it it-current"><span class="it-i it-[a-z-]+" aria-hidden="true"><svg/, `${text} request line has an icon`);
  }
});

test("a link's thread line is one link icon, its words and the other card's ref linked with its lane ring, and is never unread", () => {
  const links = ui.linkContext([{ key: 'w/A2', id: 'A2', ref: '#12', file: 'w', lane: 'progress' }], 'w/A1');
  const html = ui.threadMessages([{ ts: ago(1), who: 'claude', kind: 'command', command: 'followup', request: true, mark: 'Follow-up', words: 'Follow-up', text: 'Follow-up #12', link: '#selectedCard=w%2FA2', card: 'w/A2' }], links, { seenAt: ago(5) });
  assert.match(html, /^<div class="msg status-line request"><span class="mark" aria-hidden="true"><span class="it it-current"><span class="it-i it-link"/);
  assert.ok(html.includes('Follow-up <a href="#selectedCard=w%2FA2">#12<span class="status link-lane progress"></span></a>'));
  assert.doesNotMatch(html, /unread/);
});

// docs/adr/2026-11-13-0230-a-card-reference-is-drawn-by-one-helper-with-its-lane-ring.md
test("one helper draws every card reference: its current ref, linked to the card, with its lane ring; a card off the board reads by its id, never its key", () => {
  const links = ui.linkContext([{ key: 'hub/T-1', id: 'T-1', ref: '#620', file: 'hub', lane: 'todo' }, { key: 'hub/T-2', id: 'T-2', ref: '#631', file: 'hub', lane: 'progress' }], 'hub/T-2');
  assert.equal(ui.cardRef('hub/T-1', links), '<a href="#selectedCard=hub%2FT-1">#620<span class="status link-lane todo"></span></a>');
  assert.equal(ui.cardRef('hub/T-9', links), '<a href="#selectedCard=hub%2FT-9">T-9</a>');
  // docs/adr/2026-11-25-1616-a-key-reads-by-its-ref-live-or-archived.md: an archived card, off the page, draws the ref
  // the server named its line by.
  assert.ok(ui.threadMessages([{ ts: ago(1), who: 'claude', kind: 'command', command: 'blocked-by', request: true, mark: 'Blocked by', words: 'Blocked by', text: 'Blocked by #9', ref: '#9', card: 'hub/T-9', link: '#selectedCard=hub%2FT-9' }], links)
    .includes('Blocked by <a href="#selectedCard=hub%2FT-9">#9</a>'));
  assert.equal(ui.cardRef('hub/T-1', { ...links, base: './' }, { className: 'card-link' }), '<a class="card-link" href="./#selectedCard=hub%2FT-1">#620<span class="status link-lane todo"></span></a>');
  // A ref in written text links through the same helper.
  assert.ok(ui.linkText('See #620.', links).includes(ui.cardRef('hub/T-1', links)));
  // Every line naming a card draws it with the helper, at the ref the card has now, whatever the line's stored text read.
  const named = [
    { ts: ago(3), who: 'claude', kind: 'command', command: 'created-from', request: true, mark: 'Created from', words: 'Created from', text: 'Created from hub/T-1', card: 'hub/T-1', link: '#selectedCard=hub%2FT-1' },
    { ts: ago(2), who: 'claude', kind: 'hub', line: 'ticket-made', mark: 'Created ticket', tone: 'blue', words: 'Created ticket', text: 'Created ticket #5', card: 'hub/T-2', link: '#selectedCard=hub%2FT-2', fault: false },
    { ts: ago(1), who: 'claude', kind: 'ask-link', words: 'Became', text: 'Became T-2', card: 'hub/T-2', link: '#selectedCard=hub%2FT-2' },
  ];
  const html = ui.threadMessages(named, links);
  assert.ok(html.includes(`Created from ${ui.cardRef('hub/T-1', links)}`));
  assert.ok(html.includes(`Created ticket ${ui.cardRef('hub/T-2', links)}`));
  assert.ok(html.includes(`Became ${ui.cardRef('hub/T-2', links)}`));
  assert.match(html, /class="msg status-line request hub tone-blue"/);
  assert.doesNotMatch(text(html), /hub\/T-\d|#5\b/);
  // A ref in the words of the board's own line links through it too.
  const blocked = ui.threadMessages([{ ts: ago(1), who: 'claude', kind: 'hub', line: 'build-paused', mark: 'Held', text: 'Paused: blocked by #620', fault: false }], links);
  assert.ok(blocked.includes(`blocked by ${ui.cardRef('hub/T-1', links, { was: '#620' })}`));
});

// docs/adr/2026-12-24-0307-only-the-hub-pauses-by-hand.md
test("a stored line of a board's own pause, which no board has now, still draws as written", () => {
  const line = { ts: ago(1), who: 'claude', kind: 'hub', line: 'paused', mark: 'Held', tone: 'grey', text: 'Paused: board paused', fault: false };
  const html = ui.threadMessages([line], {});
  assert.match(html, /class="msg status-line request hub".*it-pause/);
  assert.match(text(html), /Paused: board paused/);
});

// docs/adr/2026-11-07-2100-a-cards-past-runs-keep-their-records-so-they-fold.md
test("a run's section reads finished or working as its lines' running says, so a finished build that lands reads working again with its finished line kept in place", () => {
  const section = (running) => {
    const r = { agent: 'Claude agent', run: 'build', running };
    const l = (n, extra) => ({ ts: ago(10 - n), who: 'claude', ...extra, ...r });
    return [l(1, { kind: 'agent', text: 'started', finished: false }), l(2, { kind: 'status', text: 'Building: x' }), l(3, { kind: 'agent', text: 'finished', finished: true }), l(4, { kind: 'status', text: 'Landing: rebasing' })];
  };
  const landing = ui.threadMessages(section(true));
  assert.match(landing, /class="msg status-line run-row running"/);
  assert.match(text(landing), /^Claude agent · working/);
  assert.match(text(ui.runLines(section(true), {})), /finished · \S.* Landing: rebasing/, 'its finished line kept in place in its notes');
  assert.match(ui.threadMessages(section(false)), /class="msg status-line run-row finished"/, 'its land over, though its newest line says nothing of it');
});

// docs/adr/2026-11-09-1200-the-board-writes-status-lines-and-only-the-orchestrator-writes-messages.md
test("the board's line is a status line with its mark, never an Orchestrator message, and only a fault is red and unread", () => {
  const quiet = { ts: ago(1), who: 'claude', kind: 'hub', line: 'host-busy', mark: 'Held', fault: false, text: 'Host is busy, work will resume when the host recovers' };
  const fault = { ts: ago(1), who: 'claude', kind: 'hub', line: 'relaunch-failed', mark: 'Fault', fault: true, tone: 'red', text: "Couldn't relaunch the builder headless: spawn ENOENT" };
  const html = ui.threadMessages([quiet]);
  assert.match(html, /<div class="msg status-line request hub"><span class="mark" aria-hidden="true"><span class="it it-current"><span class="it-i it-pause"/);
  assert.doesNotMatch(html, /Orchestrator/);
  assert.match(ui.threadMessages([fault]), /<div class="msg status-line request hub tone-red">/);
  assert.match(ui.MARK_ICONS.Blocked, /circle/);
  assert.match(ui.MARK_ICONS.Fault, /it-warn/);
  // The window opens from the oldest unread line: a fault reaches past the last three messages, a quiet line doesn't.
  const msg = (h) => ({ ts: ago(h), who: 'love', text: `m${h}` });
  const older = [{ ...fault, ts: ago(9) }, msg(8), msg(7), msg(6), msg(5)];
  assert.match(ui.threadMessages(older, {},{ seenAt: ago(10) }), /relaunch/);
  assert.doesNotMatch(ui.threadMessages([{ ...quiet, ts: ago(9) }, ...older.slice(1)], {},{ seenAt: ago(10) }), /Host is busy/);
});

test('every status line kind takes the shared status-line class', () => {
  const lines = [
    { ts: ago(1), who: 'claude', kind: 'hub', line: 'pulled', mark: 'Held', text: 'Pulled in' },
    { ts: ago(1), who: 'claude', kind: 'move', text: 'Moved' },
    { ts: ago(1), who: 'claude', kind: 'status', text: 'Reading' },
    { ts: ago(1), who: 'claude', kind: 'agent', text: 'Opus started' },
    { ts: ago(1), who: 'claude', kind: 'visual', link: 'visuals/A1/x.html', text: 'Page' },
    { ts: ago(1), who: 'claude', kind: 'calls', text: 'Opus', calls: ['a'] },
  ];
  for (const m of lines) assert.match(ui.threadMessages([m]), /^<(div|details) class="msg status-line /, m.kind);
});

// docs/adr/2026-11-13-1959-every-status-line-shows-its-time-from-one-shell.md
test('every status line kind line() draws carries its time, a folded run its newest line\'s and judgment calls their posted one before verified', () => {
  const at = (h) => ui.time(ago(h));
  const run = { agent: 'Claude main', run: 'main' };
  const lines = [
    { ts: ago(1), who: 'claude', kind: 'ask-link', words: 'Became', card: 'site/S21', text: 'Became S21', link: '#selectedCard=site%2FS21' },
    { ts: ago(1), who: 'claude', kind: 'visual', link: 'visuals/A1/x.html', text: 'Page' },
    { ts: ago(1), who: 'claude', request: true, words: 'Made', card: 'w/A-1', link: '#selectedCard=w%2FA-1', mark: 'move', text: 'Made A-1' },
    { ts: ago(1), who: 'love', request: true, text: 'Grill requested', by: 'Dana Reyes' },
    { ts: ago(1), who: 'claude', kind: 'hub', line: 'serve-failed', mark: 'Held', text: 'Serve failed', detail: 'boom', fault: true },
    { ts: ago(1), who: 'claude', kind: 'hub', line: 'pulled', mark: 'Held', text: 'Pulled in' },
    { ts: ago(1), who: 'claude', kind: 'move', text: 'Moved' },
    { ts: ago(1), who: 'claude', kind: 'hub', line: 'questions-added', link: 'questions.html#q1', questions: ['q1', 'q2'], text: '2 questions added', open: true },
    { ts: ago(1), who: 'claude', kind: 'status', text: 'Reading' },
    { ts: ago(1), who: 'claude', kind: 'agent', text: 'Opus started' },
    { ts: ago(1), who: 'claude', kind: 'calls', text: 'Opus', calls: ['a'], verified: null },
  ];
  for (const m of lines) assert.ok(text(ui.threadMessages([m])).includes(`· ${at(1)}`), m.kind || m.text);
  const fold = ui.threadMessages([{ ts: ago(3), who: 'claude', kind: 'agent', text: 'Claude main started', ...run }, { ts: ago(2), who: 'claude', kind: 'status', text: 'Step', ...run }]);
  assert.ok(fold.split('</summary>')[0].includes(`· ${at(2)}`), 'a folded run shows its newest line\'s time');
  const verified = text(ui.threadMessages([{ ...lines.at(-1), verified: { at: ago(0.5) } }]));
  assert.ok(verified.includes(`· ${at(1)} · verified ${at(0.5)}`), verified);
});

// docs/adr/2026-11-17-0300-a-task-with-no-ticket-shows-its-t-n-on-the-badge.md: a card with no ticket wears a quiet badge
// of its T-<n> in the ticket slot; a ticket replaces it.
test('a task wears its T-number where a ticket would be, and a ticketed card its ticket', () => {
  const task = { ...workCard, key: 'w/T-8', id: 'T-8', ref: 'T-8', ticket: null, pr: null, prs: [] };
  assert.match(workLines(task), /<span class="chip tone-quiet" title="T-8 · a task, no ticket">T-8<\/span>/);
  const ticketed = { ...task, ref: '#451', ticket: { id: '#451', url: 'https://github.com/o/r/issues/451', source: 'github' } };
  assert.doesNotMatch(workLines(ticketed), />Task</);
  assert.match(workLines(ticketed), />#451</);
  assert.match(workLines({ ...task, ticket: { id: 'INT-3', url: null, source: null } }), /title="INT-3 · not from this board’s ticket source">INT-3</);
});

test('a fault line with an error draws as a closed section: its title shows, the whole error sits in a monospace block, escaped', () => {
  const why = 'Warning: client version "1.104.5" != tailscaled server version "1.96.2"\nCouldn\'t open try port 8504 <denied>';
  const html = ui.threadMessages([{ ts: ago(1), who: 'claude', kind: 'hub', line: 'run-failed', mark: 'Fault', fault: true, tone: 'red', text: 'Serve failed (exit 1)', detail: why }]);
  assert.match(html, /<details class="msg status-line request hub fault-detail tone-red"><summary>.*Serve failed \(exit 1\).*<\/summary><pre class="fault-error">/s);
  assert.ok(html.includes('&lt;denied&gt;') && html.includes('client version &quot;1.104.5&quot;'));
  assert.doesNotMatch(html, /<details[^>]* open/);
  assert.doesNotMatch(ui.threadMessages([{ ts: ago(1), who: 'claude', kind: 'hub', line: 'exited-twice', mark: 'Fault', fault: true, text: 'x' }]), /<details/);
});

test('the hub pause banner with Keep going is the one the board shows', () => {
  const resets_at = new Date(NOW + 3600_000).toISOString();
  const pause = usageGate({ claude: { five_hour: { used_percentage: 95, resets_at, state: 'live' } }, now: NOW });
  assert.match(context.HubUI.pauseBanner(pause), /action="\/_hub\/settings\/keep-going"><button class="btn quiet" name="value" value="on">Keep going/);
});

test("a link to a card on the board ends with that card's lane ring; an id with no card stays plain", () => {
  const items = [{ key: 'w/A1', file: 'w', id: 'A1', ref: '#186', lane: 'review' }, { key: 'w/A2', file: 'w', id: 'A2', ref: 'INT-5', lane: 'progress', internal: true }];
  const html = ui.linkText('#186 and INT-5 and #999 and ENG-1', ui.linkContext(items, 'w/A1'));
  assert.match(html, /<a href="#selectedCard=w%2FA1">#186<span class="status link-lane review"><\/span><\/a>/);
  assert.match(html, /<a href="#selectedCard=w%2FA2">INT-5<span class="status link-lane progress"><\/span><\/a>/);
  assert.doesNotMatch(html, /(#999|ENG-1)<span class="status link-lane/);
});

test('a link to a card shows its current ref, with the id as written as the hover title', () => {
  const items = [{ key: 'w/A1', file: 'w', id: 'T-57', ref: 'PAD-123', lane: 'review' }];
  const html = ui.linkText('see T-57 and PAD-123', ui.linkContext(items, 'w/A1'));
  assert.match(html, /<a href="#selectedCard=w%2FA1" title="was T-57">PAD-123<span/);
  assert.match(html, /<a href="#selectedCard=w%2FA1">PAD-123<span/);
  assert.doesNotMatch(html, />T-57</);
});

test("only written messages count toward a thread's newest 3: command lines and bare request lines are neither shown as hidden messages nor unread", () => {
  const at = (n) => `2020-01-01T10:${String(n).padStart(2, '0')}:00.000Z`;
  const msgs = [
    { ts: at(0), who: 'claude', text: 'One' },
    { ts: at(1), who: 'claude', text: 'Two' },
    { ts: at(2), who: 'claude', text: 'Three' },
    { ts: at(3), who: 'claude', kind: 'command', command: 'staged', request: true, mark: 'Marked as staged', text: 'Marked as staged' },
    { ts: at(4), who: 'claude', kind: 'command', command: 'readied', request: true, mark: 'Marked as ready', text: 'Marked as ready' },
    { ts: at(5), who: 'claude', kind: 'command', command: 'related', request: true, card: 'hub/T-1', link: '#selectedCard=hub%2FT-1', text: 'Related to hub/T-1' },
    { ts: at(6), who: 'love', via: 'site', kind: 'visual-request', request: true, command: 'visual', mark: 'Visual requested', text: 'Visual requested' },
  ];
  const html = ui.threadMessages(msgs, {},{ seenAt: at(59), more: 0 });
  for (const w of ['One', 'Two', 'Three']) assert.match(html, new RegExp(`>${w}`));
  assert.doesNotMatch(html, /thread-more/);
  assert.equal(ui.isMessage({ ts: at(6), request: true, kind: 'visual-request' }), false);
  assert.equal(ui.isMessage({ ts: at(6), who: 'love', kind: 'visual-request', text: 'Show it' }), true);
});

// The sidebar's data with every state that can hold of the host at once, each taken off by name.
const hostData = (...without) => {
  const has = (name) => !without.includes(name);
  const site = (route, title, state) => ({ route, title, board: true, icon: '', state, sub: null });
  const failing = [{ site: 'Shop', link: 'github' }, { site: 'Shop', link: 'events' }];
  return {
    sites: [site('blog', 'Blog', has('down') ? 'down' : 'up'), site('shop', 'Shop', 'up'), site('web', 'Web <1>', has('down') ? 'down' : 'up')],
    hub: has('down') ? { tone: 'down', word: 'down', detail: '1 of 3 sites up', failing: has('degraded') ? failing : [] }
      : has('degraded') ? { tone: 'wait', word: 'degraded', detail: '3 of 3 sites up · 2 links failing', failing }
        : { tone: 'ok', word: 'healthy', detail: '', failing: [] },
    pause: {
      ...(has('paused') ? { paused: true, resets_at: new Date(NOW + 3600_000).toISOString() } : {}),
      machine: has('busy') ? { state: 'busy', reason: 'swapping 420 MB/min', since: new Date(NOW - 42 * 60_000).toISOString() } : { state: 'normal', reason: null },
    },
  };
};
const HOST_STATES = ['down', 'degraded', 'busy', 'paused'];

// [The Hub row is one word, and Host load says the rest](../docs/adr/2026-12-30-1812-the-hub-row-is-one-word-and-host-load-says-the-rest.md)
test('the Hub row is a dot and one word in every state: down, degraded, busy, paused, then healthy, the first that holds', () => {
  const hubRow = (data) => /<a class="sb-row" href="\/_hub\/">[^]*?<span class="sb-sub">([^]*?)<\/span><\/span><\/a>/.exec(ui.sidebar(data, { now: NOW }))[1];
  const only = (colour, word) => `<span class="sb-status"><button type="button" class="sb-load" data-load-sheet aria-label="${word}, host load" aria-haspopup="dialog">`
    + `<span class="it it-${colour}"><span class="it-i it-dot" aria-hidden="true"></span><span class="it-w">${word}</span></span></button></span>`;
  for (const [without, colour, word] of [
    [[], 'red', 'down'],
    [['down'], 'orange', 'degraded'],
    [['down', 'degraded'], 'orange', 'busy'],
    [['down', 'degraded', 'busy'], 'grey', 'paused'],
    [HOST_STATES, 'green', 'healthy'],
    // Each alone reads its own word.
    ...HOST_STATES.map((name, i) => [HOST_STATES.filter((n) => n !== name), ['red', 'orange', 'orange', 'grey'][i], name]),
  ]) assert.equal(hubRow(hostData(...without)), only(colour, word), `without ${String(without) || 'nothing'}`);
});

test('Host load says the rest under its title, a line for each state that holds, before the load is read, and none when healthy', () => {
  const lines = (data) => [...ui.loadStatus(data, NOW).matchAll(/<p>([^]*?)<\/p>/g)].map((m) => text(m[1]));
  const until = ui.usageClock(new Date(NOW + 3600_000).toISOString());
  const down = 'down: Blog, Web <1>';
  const degraded = 'degraded: Shop (GitHub polling), Shop (Events)';
  const busy = 'busy: swapping 420 MB/min (42m)';
  assert.deepEqual(lines(hostData()), [down, degraded, busy, `paused until ${until}`]);
  assert.deepEqual(lines(hostData('down', 'degraded')), [busy, `paused until ${until}`], 'a pause and a busy host, both lines');
  assert.deepEqual(lines(hostData('down', 'busy', 'paused')), [degraded]);
  assert.deepEqual(lines(hostData('degraded', 'busy', 'paused')), [down]);
  assert.equal(ui.loadStatus(hostData(...HOST_STATES), NOW), '', 'healthy adds no line');
  assert.equal(ui.loadStatus(null, NOW), '', 'no sidebar data yet');
  assert.match(ui.loadStatus(hostData(), NOW), /class="it it-red"[^]*class="it it-orange"[^]*class="it it-orange" data-since="[^"]+" data-word="busy: swapping 420 MB\/min"[^]*class="it it-grey"/, 'each in its colour, busy counting on');
  assert.equal(lines({ ...hostData(), pause: { paused: true, resets_at: 'forever', machine: { state: 'normal' } } }).at(-1), 'paused until you resume');
  const head = text(ui.loadSheet(null, { sidebarData: hostData('down', 'degraded', 'paused'), now: NOW }));
  assert.equal(head, `Host load ✕ ${busy} Reading the host…`);
});

// docs/adr/2026-11-13-0026-the-busy-hub-row-opens-whats-loading-the-host.md
// docs/adr/2026-11-16-1915-the-hub-status-opens-the-load-sheet-at-any-load-collapsed.md
test("the Hub row's status opens host load at any load: the load now and over its window, then every group collapsed and a held Stop on orphans alone", () => {
  const machine = { state: 'busy', busy: true, reason: 'load high', since: new Date(NOW - 42 * 60_000).toISOString() };
  const busy = ui.sidebar({ pause: { state: 'normal', machine }, sites: [], hub: { tone: 'ok', word: 'healthy', detail: '' } });
  assert.equal(busy.match(/data-load-sheet/g).length, 1, 'the word is the only control on the row');

  assert.match(text(ui.loadSheet(null)), /Host load ✕ Reading the host…/);
  const H = 3600;
  const since = (s) => new Date(NOW - s * 1000).toISOString();
  const data = {
    load: 58.04, cores: 10,
    samples: [{ at: ago(2 / 60), load: 31 }, { at: ago(1 / 60), load: 63 }, { at: ago(0), load: 58 }],
    groups: [
      { key: 'orphan', title: 'Looks orphaned', rows: [{ pid: 4127, cmd: 'node --test board/server.test.mjs', startedAt: since(5 * 24 * H), cpu: 212, owner: 'no board or session' }, { pid: 5530, cmd: 'node board/server.mjs --port 4431', startedAt: since(3 * 24 * H), cpu: 38.4, owner: 'no board or session' }] },
      { key: 'suite', title: 'Test suites', rows: [{ pid: 122, cmd: 'node --test hub/hub.test.mjs', startedAt: since(720), cpu: 96, owner: 'T-171 build' }] },
      { key: 'session', title: 'Claude sessions', rows: [{ pid: 200, cmd: 'Hub Orchestrator', startedAt: since(9 * H), cpu: 3, owner: 'orchestrator' }] },
      { key: 'other', title: 'Other', rows: [{ pid: 300, cmd: 'mds_stores', startedAt: since(40), cpu: 18, owner: '' }] },
    ],
  };
  const sheet = ui.loadSheet(data, { now: NOW });
  assert.match(text(sheet), /^Host load ✕ 58 now, 10 cores 50\.7 average 1hr ago now /);
  assert.match(sheet, /<button type="button" class="ls-window" data-window="1" aria-label="Load over the last 1hr; tap for the next window">1hr ago<\/button>/,
    'two minutes of samples fill no window past the first, so a tap stays on 1hr');
  assert.match(sheet, /<polyline [^>]*points="115\.9,[\d.]+ 118,[\d.]+ 120,[\d.]+"/, 'a sample sits where its minute falls in the window');
  const folds = [...sheet.matchAll(/<button type="button" class="ls-fold" data-fold="(\w+)" aria-expanded="(true|false)">(.*?)<\/button>/g)].map((m) => [m[1], m[2], text(m[3])]);
  assert.deepEqual(folds, [
    ['orphan', 'false', '› Looks orphaned 2 · 250%'], ['suite', 'false', '› Test suites 1 · 96%'], ['session', 'false', '› Claude sessions 1 · 3%'], ['other', 'false', '› Other 1 · 18%'],
  ]);
  assert.equal([...sheet.matchAll(/<div class="ls-inner"( hidden)?>/g)].map((m) => Boolean(m[1])).join(), 'true,true,true,true', 'every group opens collapsed');
  // A re-read after a Stop keeps the groups the owner opened.
  const reread = ui.loadSheet(data, { now: NOW, open: new Set(['orphan', 'other']) });
  assert.equal([...reread.matchAll(/<div class="ls-inner"( hidden)?>/g)].map((m) => Boolean(m[1])).join(), 'false,true,true,false');
  assert.match(reread, /data-fold="orphan" aria-expanded="true"/);
  assert.match(text(sheet), /node --test board\/server\.test\.mjs no board or session · pid 4127 \(5d\) 212% Stop node board\/server\.mjs --port 4431 no board or session · pid 5530 \(3d\) 38% Stop /, 'an orphan names its pid, with no confirm row');
  assert.match(sheet, /<button type="button" class="ls-stop" data-stop="4127" aria-label="Hold to stop node --test board\/server\.test\.mjs \(pid 4127\)"><span class="hold-fill" aria-hidden="true"><\/span><span>Stop<\/span><\/button>/);
  assert.match(text(sheet), /node --test hub\/hub\.test\.mjs T-171 build \(12m\) 96%/);
  assert.match(text(sheet), /Hub Orchestrator orchestrator \(9h\) 3%/);
  assert.match(text(sheet), /mds_stores 18%/);
  assert.deepEqual([...sheet.matchAll(/data-stop="(\d+)"/g)].map((m) => m[1]), ['4127', '5530'], 'Stop on orphans alone');
  assert.doesNotMatch(sheet, /ls-confirm|Hold Stop/, 'no confirm row and no helper line');
  assert.equal([...sheet.matchAll(/<p class="ls-refused" role="alert" hidden><\/p>/g)].length, 2, 'a refusal shows in its orphan row');
  assert.match(sheet, /class="ls-cpu hot">212%/);

  assert.doesNotMatch(sheet, /ls-busy/, 'green while the hub does not read busy');
  assert.match(ui.loadSheet({ ...data, busy: 'load' }, { now: NOW }), /<div class="ls-load ls-busy">/, 'orange while load holds the host busy');
  assert.match(ui.loadSheet({ ...data, busy: 'both' }, { now: NOW }), /<div class="ls-load ls-busy">/);
  assert.doesNotMatch(ui.loadSheet({ ...data, busy: 'memory' }, { now: NOW }), /ls-busy/, 'green while only memory holds it');
  assert.doesNotMatch(sheet, /<polyline [^>]*stroke="/, 'the line takes its colour from the sheet');

  assert.match(text(ui.loadSheet({ ...data, groups: [] })), /Nothing is loading the host\.$/);
  assert.match(text(ui.loadSheet({ ...data, groups: null })), /ps gave no answer in time, as happens on a busy host\. Try again in a moment\.$/);
  assert.match(text(ui.loadSheet({ ...data, samples: [] })), /58 now, 10 cores No samples yet/);
  // The ages are words of each row's start, which the page counts on after the sheet drew.
  assert.ok(sheet.includes(`<span data-since="${since(720)}" data-word="T-171 build">T-171 build (12m)</span>`));
  const el = { dataset: { since: since(720), word: 'T-171 build' }, childNodes: [], textContent: '', replaceChildren(...kids) { this.textContent = kids.join(''); } };
  ui.recount({ querySelectorAll: () => [el] }, NOW + 5 * 60_000);
  assert.equal(el.textContent, 'T-171 build (17m)', 'a later page tick words it again');
});

// docs/adr/2026-12-30-2240-host-load-comes-with-each-minutes-reading.md
test("a past reading says its time: the lines end there, the host's lines keep their count, and offline the list's place says it will show", () => {
  const at = new Date(NOW - 3 * 3600_000).toISOString();
  const samples = Array.from({ length: 60 }, (_, i) => ({ at: new Date(Date.parse(at) - (59 - i) * 60_000).toISOString(), load: 4 }));
  const data = { at, load: 4, cores: 10, busy: null, memory: null, samples };
  const time = ui.usageClock(at);
  const host = hostData('down', 'degraded', 'paused');
  host.pause.machine.since = new Date(Date.parse(at) - 42 * 60_000).toISOString();
  const sheet = ui.loadSheet(data, { sidebarData: host, now: NOW, past: true, offline: true });
  assert.equal(text(sheet), `Host load ✕ busy: swapping 420 MB/min (42m) As of ${time} 4 on 10 cores 4 average 1hr before ${time} The process list will show once you’re back online.`);
  assert.match(sheet, /<polyline [^>]*points="0,[^"]* 120,[\d.]+"/, 'the line fills the hour before the reading');
  assert.doesNotMatch(sheet, /data-since|data-stop/, 'nothing counts on and there is no Stop');
  assert.match(text(ui.loadSheet(null, { offline: true })), /^Host load ✕ Host load will show once you’re back online\.$/);
  assert.match(text(ui.loadSheet(data, { now: NOW - 3 * 3600_000 })), /4 now, 10 cores .* Reading the host…$/, 'a fresh copy reads as now, its list on its way');
});

test('the load window is its axis label: a tap goes 1hr, 3hr, 6hr, 12hr, 24hr ago and back, stopping at the first window the samples do not fill', () => {
  // One sample a minute, oldest first, over the last `hours`.
  const minutes = (hours, load = (i) => i % 7) => {
    const n = Math.round(hours * 60);
    return Array.from({ length: n }, (_, i) => ({ at: new Date(NOW - (n - 1 - i) * 60000).toISOString(), load: load(i) }));
  };
  const sheet = (samples, hours) => ui.loadSheet({ load: 2, cores: 10, samples, groups: [] }, { now: NOW, hours });
  const label = (html) => html.match(/<button type="button" class="ls-window" data-window="(\d+)"[^>]*>([^<]*)<\/button>/).slice(1).join(' → ');

  assert.deepEqual(plain(ui.loadWindows(minutes(24), NOW)), [1, 3, 6, 12, 24]);
  assert.deepEqual(plain(ui.loadWindows(minutes(5), NOW)), [1, 3, 6], 'five hours of samples reach 6hr at longest');
  assert.deepEqual(plain(ui.loadWindows(minutes(0.5), NOW)), [1]);
  assert.deepEqual(plain(ui.loadWindows([], NOW)), [1]);

  const day = minutes(24);
  assert.deepEqual([1, 3, 6, 12, 24].map((h) => label(sheet(day, h))), ['3 → 1hr ago', '6 → 3hr ago', '12 → 6hr ago', '24 → 12hr ago', '1 → 24hr ago']);
  const five = minutes(5);
  assert.deepEqual([1, 3, 6].map((h) => label(sheet(five, h))), ['3 → 1hr ago', '6 → 3hr ago', '1 → 6hr ago']);
  assert.equal(label(sheet(five, 24)), '1 → 6hr ago', 'a window past the samples draws the longest they reach');
  assert.equal(label(sheet(minutes(0.5), 1)), '1 → 1hr ago');

  // The average follows the window: the last hour at 4, the hours before it at 0.
  const recent = minutes(5, (i) => (i >= 240 ? 4 : 0));
  assert.match(text(sheet(recent, 1)), / 4 average 1hr ago now/);
  assert.match(text(sheet(recent, 3)), / 1\.3 average 3hr ago now/);
  assert.match(text(sheet(recent, 6)), / 0\.8 average 6hr ago now/);
  // However many samples the window holds, the line has at most 60 points, the window's start at its left edge and now at its right.
  const xs = (html) => html.match(/points="([^"]*)"/)[1].split(' ').map((p) => Number(p.split(',')[0]));
  assert.equal(xs(sheet(day, 24)).length, 60);
  assert.equal(xs(sheet(day, 1)).length, 60);
  assert.deepEqual([xs(sheet(day, 24))[0], xs(sheet(day, 24)).at(-1)], [0, 120]);
  assert.equal(xs(sheet(five, 6))[0], 20.3, 'five hours in the 6hr window start a sixth of the way in');
  assert.doesNotMatch(sheet(day, 1), /min ago|day|hour/, 'only the hr words');
});

// docs/adr/2026-12-04-1200-host-load-shows-memory-used-of-total-under-cpu.md
test('Host load shows memory used of total under CPU, its graph over the same window, orange only while memory holds the host busy', () => {
  const GB = 1024 ** 3;
  // A day of samples a minute: load at 2, memory at 10 GB, the last hour at 12 GB.
  const day = Array.from({ length: 1440 }, (_, i) => ({ at: new Date(NOW - (1439 - i) * 60000).toISOString(), load: 2, used: (i >= 1380 ? 12 : 10) * GB }));
  const memory = { used: 12.34 * GB, total: 16 * GB, pressure: 'normal', stall: null, reason: null };
  const data = { load: 2, cores: 10, busy: null, memory, samples: day, groups: [] };
  const sheet = (more = {}, hours = 1) => ui.loadSheet({ ...data, ...more }, { now: NOW, hours });
  const rows = (html) => [...html.matchAll(/<div class="ls-load( ls-busy)?( ls-mem)?">/g)].map((m) => [Boolean(m[1]), Boolean(m[2])]);

  assert.match(text(sheet()), /^Host load ✕ 2 now, 10 cores 2 average 1hr ago now 12\.3 GB of 16 GB 12 average 1hr ago now memory pressure normal Nothing is loading the host\.$/);
  assert.match(text(sheet({}, 3)), / 3hr ago now 12\.3 GB of 16 GB 10\.7 average 3hr ago now /, 'the average follows the window CPU shows');
  assert.deepEqual([...sheet({}, 6).matchAll(/class="ls-window" data-window="(\d+)" aria-label="([^"]*)"/g)].map((m) => m.slice(1)), [
    ['12', 'Load over the last 6hr; tap for the next window'], ['12', 'Memory used over the last 6hr; tap for the next window'],
  ], 'either label taps both rows to the next window');
  assert.equal(sheet().match(/<line [^>]*y1="([\d.]+)"/g).length, 2, 'each graph has its dashed line, memory at its total');

  assert.deepEqual(rows(sheet()), [[false, false], [false, true]], 'both green while the host is not busy');
  assert.deepEqual(rows(sheet({ busy: 'load' })), [[true, false], [false, true]], 'load alone turns CPU orange');
  const swapping = 'swapping 400 MB/min, memory pressure warn (largest process: node, 3 GB)';
  assert.deepEqual(rows(sheet({ busy: 'memory', memory: { ...memory, pressure: 'warn', reason: swapping } })), [[false, false], [true, true]], 'memory alone turns the memory row orange');
  assert.deepEqual(rows(sheet({ busy: 'both' })), [[true, false], [true, true]]);
  assert.match(text(sheet({ busy: 'memory', memory: { ...memory, pressure: 'warn', reason: swapping } })), /12\.3 GB of 16 GB 12 average 1hr ago now swapping 400 MB\/min, memory pressure warn \(largest process: node, 3 GB\) /, 'the holder named only in the busy words');

  // Linux: no pressure level, its memory stalls when the kernel has them.
  assert.match(text(sheet({ memory: { ...memory, pressure: null, stall: 2.5 } })), /1hr ago now memory stalls 2\.5% Nothing/);
  assert.match(text(sheet({ memory: { ...memory, pressure: null } })), /12 average 1hr ago now Nothing/, 'neither reading: no words under the graph');
  assert.match(text(sheet({ samples: day.map(({ at, load }) => ({ at, load, used: null })) })), /12\.3 GB of 16 GB No samples yet/, 'memory history starts empty');
  assert.deepEqual(rows(sheet({ memory: null })), [[false, false]], 'no memory row when used memory was not read');
});

test('a card whose planner is queued for the usage reset ends its alert row with a grey bold paused', () => {
  const alert = (it) => /<div class="line6 sub card-alert">(.*?)<\/div>/.exec(workLines({ ...workCard, laneSince: '2020-01-01T10:00:00.000Z', ...it }))?.[1];
  assert.equal(alert({ plannerQueued: true }), '<span class="paused">paused</span>');
  assert.equal(alert({ plannerQueued: false }), undefined);
  assert.match(alert({ plannerQueued: true, stalled: true }), /card-stalled">stalled<\/span><span class="sep"> · <\/span><span class="paused">paused<\/span>$/);
});

// docs/adr/2026-11-15-0715-a-merge-mode-done-card-shows-its-commit-as-a-badge.md
test("a Merge-mode Done card's commit is a purple badge of its short sha in mono, a link when it has a url, plain when not, and nothing without one", () => {
  const linked = ui.commitChip({ commit: { sha: 'abcdef0', url: 'https://github.com/o/r/commit/abcdef0' } });
  assert.equal(text(linked), 'abcdef0');
  assert.match(linked, /^<a class="chip tone-merged" href="https:\/\/github.com\/o\/r\/commit\/abcdef0" [^>]*target="_blank"[^>]*><code>abcdef0<\/code><\/a>$/);
  assert.match(ui.commitChip({ commit: { sha: 'abcdef0', url: null } }), /^<span class="chip tone-merged"[^>]*><code>abcdef0<\/code><\/span>$/);
  assert.equal(ui.commitChip({ commit: null }), '');
  assert.equal(ui.prChips({ commit: { sha: 'abcdef0', url: null }, prs: [] }), '');
});

// docs/adr/2026-11-16-1030-a-thread-replys-and-an-answers-attachments-send-atomically-with-thumbnails.md
test("an unsent thread reply's line draws its box's tiles in the uploads wrapper, and a sent one its files as attachments", () => {
  const shot = { name: 'shot.png', url: 'uploads/1-shot.png', type: 'image/png' };
  const list = [{ id: 'f1', name: 'bad.png', type: 'image/png', preview: 'blob:bad', status: 'error', error: 'Upload failed' }];
  const unsent = ui.threadMessages([{ ts: ago(1), who: 'love', kind: 'item-message', text: 'See', files: [], uploads: { box: 'send:s1', list }, sendId: 's1', state: 'failed' }]);
  assert.ok(unsent.includes(`<div data-uploads="send:s1">${ui.uploadTiles(list)}</div>`));
  assert.match(unsent, /data-unattach="f1"/);
  assert.ok(ui.threadMessages([{ ts: ago(1), who: 'love', kind: 'item-message', text: 'See', files: [shot], sendId: 's2', state: 'sending' }]).includes(ui.attachments([shot])));
});

// docs/adr/2026-11-16-1200-the-server-sends-a-cards-footer-and-builder-words.md
test("the footer draws the server's words as sent, comparing none of the card's fields, and the builder line draws its words with the age", () => {
  const laneSince = ago(24 * 2);
  const card = { ...workCard, lane: 'todo', pr: null, prs: [], reviewers: [], next: null, laneSince, stale: false, ownerBlock: null, blockedBy: [], blockedUntil: 'ignored' };
  const footer = [{ kind: 'stale', words: 'stale' }, { kind: 'blocked', lead: 'blocked by ', deps: [{ key: 'w/B1', ref: '#61', lane: 'progress' }], tail: ', waiting' },
    { kind: 'pause', paused: true, words: 'paused · usage pause' }];
  assert.match(lines(ui.workLines({ ...card, footer })).at(-1), /^.* · stale · blocked by #61 ?, waiting · paused · usage pause$/);
  assert.equal(lines(ui.workLines({ ...card, footer: [] })).at(-1), ui.cardTime(laneSince));
  const at = new Date(NOW - 4 * 60000).toISOString();
  assert.equal(text(ui.builderLine({ words: 'stopped · Running tests', alive: true, progress: null, at })), 'stopped · Running tests (4m)');
});

// [A task nobody asked for by hand arrives in Todo as Triaging](../docs/adr/2026-12-18-1430-a-task-nobody-asked-for-by-hand-arrives-in-todo-as-triaging.md)
test('New is one list, counting every entry, which its remembered state shuts', () => {
  const card = (id) => ({ kind: 'work', id, key: `w/${id}`, ref: id, isNew: true, created: ago(2), ask: { eventId: id, askedAt: ago(2), canEdit: true, text: `Ask ${id}`, files: [], state: 'waiting' } });
  const strip = (open) => ui.newStrip(ui.newEntries({ items: [card('T-1'), card('T-2')], merges: [] }, {}), { open });
  assert.match(strip(), /<details class="lane new-lane" data-lane="new" open><summary><span class="lane-name">New<\/span><span class="count">2<\/span>/);
  assert.equal(strip().match(/<details class="lane/g).length, 1);
  assert.match(strip({ new: false }), /<details class="lane new-lane" data-lane="new" >/);
});

test("a New ask the orchestrator wakes for reads waking up and deletes, with no Edit", () => {
  const sent = ago(1);
  const strip = ui.newStrip(ui.newEntries({ items: [{ kind: 'work', id: 'T-3', key: 'w/T-3', ref: 'T-3', isNew: true, created: sent, ask: { eventId: 'a1', askedAt: sent, canEdit: true, text: 'Fix it', files: [], state: 'starting' } }], merges: [] }, {}));
  assert.ok(strip.includes(ui.wakingUp(sent, 'pickup-wait')));
  assert.match(strip, /data-withdraw="a1"/, 'it deletes and has no Edit');
  assert.doesNotMatch(strip, /data-edit/);
});

// docs/adr/2026-12-22-1130-waking-up-is-the-phase-before-thinking.md
test("a message, a tap's line, a builder's calls, a board's question and a card the orchestrator wakes for read waking up, grey with a pulsing dot, from when the wait began, and waiting otherwise", () => {
  const sent = ago(3);
  const waking = ui.wakingUp(sent);
  assert.match(waking, /^<span class="gray-pulse" data-since="[^"]+" data-word="waking up"><span class="it it-current"><span class="it-i it-pulse" aria-hidden="true"><\/span><\/span>waking up \(3h\)<\/span>$/);
  const mine = (state) => ({ ts: sent, who: 'love', via: 'site', kind: 'item-message', text: 'Fix it', eventId: 'e1', reply: null, state });
  const tap = (state) => ({ ts: sent, who: 'love', via: 'site', kind: 'prototype-request', text: 'Prototype requested', request: true, command: 'prototype', eventId: 'e2', reply: null, state });
  const calls = (state) => ({ ts: sent, who: 'claude', kind: 'calls', calls: [{ text: 'a call' }], text: 'calls', verified: null, state });
  for (const line of [mine, tap, calls]) {
    assert.ok(ui.threadMessages([line('starting')]).includes(waking), line.name);
    assert.ok(ui.threadMessages([line('waiting')]).includes(waitingSince(sent)), line.name);
  }
  const question = (state) => ui.newStrip(ui.newEntries({ items: [], merges: [], boardAsks: [{ id: 'q1', sent, text: 'Why?', from: { words: '/other', link: '/other/' }, state }] }, {}));
  assert.ok(question('starting').includes(ui.wakingUp(sent, 'pickup-wait')));
  assert.ok(question('waiting').includes('data-word="waiting…"'));
  const card = (waking_) => workLines({ ...workCard, lane: 'progress', laneSince: '2020-01-01T10:00:00.000Z', waits: [{ kind: 'calls', since: sent, picked: null, next: 'x' }], ...(waking_ ? { waking: true } : {}) });
  assert.ok(card(true).includes(`<div class="line3 sub agent in-progress waiting-gray">${waking}`));
  assert.match(card(false), /data-word="waiting for orchestrator"/);
});

// docs/adr/2026-11-16-2300-a-starting-board-shows-its-sessions-liveness-activity-and-prompt.md
test("a starting course's row shows its session's last activity, a grey stalled with no Retry, and a failed one reads /teach failed where a failed board reads failed to start", () => {
  const now = Date.parse('2026-11-16T22:00:00.000Z');
  const at = (seconds) => new Date(now - seconds * 1000).toISOString();
  const base = { route: 'shop', title: 'Shop', course: true, step: 'starting', stepAt: at(42), failed: false };
  const row = (s) => /<div class="sb-row sb-starting sb-course" data-starting="shop">.*?<\/div>(?=<\/div><\/section>)/.exec(ui.sidebar({ sites: [], starting: [{ ...base, ...s }] }, { now }))[0];
  const caption = (colour, words, since, age) => `<span class="sb-sub sb-step${colour === 'grey' ? ' sb-stalled' : ''}"><span class="it it-${colour}" data-since="${since}" data-word="${words}"><span class="it it-current"><span class="it-i it-dot" aria-hidden="true"></span></span>${[words, age].filter(Boolean).join(' ')}</span></span>`;
  assert.equal(text(ui.startCaption({ ...base, activity: 'loading the kickflip skill' }, now)), 'loading the kickflip skill');
  assert.equal(text(ui.startCaption({ ...base, activity: 'x', stalled: true, quietSince: at(200) }, now)), 'stalled (3m)');
  assert.ok(row({ activity: 'Searching the web' }).endsWith(`${caption('orange', 'Searching the web', at(42), '')}</span></div>`));

  const stalled = row({ activity: 'Searching the web', stalled: true, quietSince: at(180) });
  assert.ok(stalled.endsWith(`${caption('grey', 'stalled', at(180), '(3m)')}</span></div>`));
  assert.doesNotMatch(stalled, /Retry|data-start-retry/, 'a course has no branch, so nothing runs it again');

  const course = ui.sidebar({ sites: [], starting: [{ ...base, failed: true, ended: true, error: 'Its session ended before it joined the hub.' }] }, { now });
  assert.match(course, /data-failed-start="shop" aria-haspopup="dialog">.*?<span class="sb-title">Shop<\/span><span class="sb-sub">\/teach failed<\/span><\/span><\/button>/);
  const board = ui.sidebar({ sites: [], starting: [{ route: 'shop', title: 'Shop', step: 'cloning', stepAt: at(42), branch: 'main', failed: true, error: 'git clone failed' }] }, { now });
  assert.match(board, /data-failed-start="shop" aria-haspopup="dialog">.*?<span class="sb-title">Shop<\/span><span class="sb-sub">failed to start<\/span><\/span><\/button>/);
});

test("a question on a card's visual shows a See the visual link row under its context, and one with no url shows no row", () => {
  const withContext = { ...question, context: 'Four fixes are left.' };
  const html = ui.questionCard({ ...withContext, url: 'visuals/T-1/four-fixes.html' });
  assert.match(html, /<div class="small"[^>]*><a href="visuals\/T-1\/four-fixes\.html">See the visual /);
  assert.ok(html.indexOf('Four fixes are left.') < html.indexOf('See the visual'));
  assert.ok(html.indexOf('See the visual') < html.indexOf('<label class="opt">'));
  assert.doesNotMatch(ui.questionCard(withContext), /See the visual/);
});

test("a message footer's X overlaps its line like a status line's, so a failed send doesn't grow the row", () => {
  // A 28px X in a ~16px footer: the vertical margins cancel the difference.
  assert.match(boardCss, /^\.msg-foot button\.send-x, \.sent-line button\.send-x \{ margin: -6px 0 -6px auto;/m);
});

test('a send on its way pulses no lower than half strength, and with reduced motion a saving one is still at half strength and a retrying one at full', () => {
  assert.match(boardCss, /@keyframes send-pulse \{ 0%, 100% \{ opacity: 1; \} 50% \{ opacity: \.5; \} \}/);
  assert.match(boardCss, /^\.saving > \.mark, \.not-sent \.it-pulse \{ animation: send-pulse 1\.4s ease-in-out infinite; \}$/m);
  assert.match(boardCss, /@media \(prefers-reduced-motion: reduce\) \{\n  \.saving > \.mark, \.not-sent \.it-pulse, \.changing, \.pfile\.retry \.perr \{ animation: none; \}\n  \.saving:not\(\.retrying\) > \.mark, \.changing:not\(\.retrying\) \{ opacity: \.5; \}\n\}/);
});

// docs/adr/2026-11-28-2157-each-pr-comment-waits-until-answered-or-skipped.md
test('a card with PR comments waiting shows an orange count beside its PR badges, and its status line keeps saying what the PR is doing', () => {
  const card = { ...workCard, queuedComments: 2 };
  assert.deepEqual(lines(workLines(card)), ['ENG-1 Five', 'Next: Waiting for PR reviewers', 'repo#7 ● 2 comments Jamie ●']);
  assert.match(workLines(card), /<\/a><span class="chip tone-notice" title="2 PR comments waiting for a reply">2 comments<\/span>/);
  assert.match(text(workLines({ ...workCard, queuedComments: 1 })), /repo#7 ● 1 comment Jamie/);
  assert.doesNotMatch(workLines({ ...workCard, queuedComments: 0 }), /comment/);
});

// docs/adr/2026-12-04-1501-the-new-task-button-knocks-while-a-board-has-no-open-tasks.md
test('a board has no open tasks while it is empty or done-only: an open card, a New ask or an unsent New task each count as one, another board\'s question does not', () => {
  const none = (items, entries = []) => ui.noOpenTasks({ items }, entries);
  assert.equal(none([]), true);
  assert.equal(none([{ lane: 'done' }, { lane: 'done' }]), true);
  for (const lane of ['todo', 'progress', 'review']) assert.equal(none([{ lane: 'done' }, { lane }]), false, lane);
  assert.equal(none([{ lane: 'todo', isNew: true }]), false);
  assert.equal(none([], [{ id: 's1', task: true }]), false);
  assert.equal(none([], [{ id: 'q1', question: {} }]), true);
});

test("the + knocks in blue every 3 s while pulsing, rests as a still ring under reduced motion, and the board's toasts lift clear of it", () => {
  const css = boardCss;
  assert.match(css, /^\.fab\.pulsing \{ box-shadow: 0 6px 18px rgba\(0,0,0,\.25\), 0 0 0 4px color-mix\(in srgb, var\(--accent\) 45%, transparent\); \}/m);
  assert.match(css, /@media \(prefers-reduced-motion: no-preference\) \{\s*\.fab\.pulsing \{[^}]*animation: fab-knock-grow 3s ease-out infinite, fab-knock-ring 3s ease-out infinite;/);
  assert.match(css, /@keyframes fab-knock-grow \{[^\n]*scale: 1\.1/);
  assert.match(css, /@keyframes fab-knock-ring \{[^\n]*0 6px 18px rgba\(0,0,0,\.25\), 0 0 0 22px/);
  assert.match(css, /^\.view-board:has\(\.fab\.pulsing\) \{ --fab-reach: 16px; \}/m);
  assert.equal(css.match(/\.view-board \.toast-stack \{[^}]*var\(--fab-reach, 0px\)[^}]*\}/g)?.length, 2, 'with and without the search bar');
});

test('a thread message clamps at 16 lines and a New strip row at 8, each with a Show more button that fitClamp shows only on overflow', () => {
  const thread = ui.threadMessages([{ ts: ago(1), who: 'love', text: 'A long message', eventId: 'e1' }]);
  assert.match(thread, /<div class="clamp"><div class="clamp-text" style="-webkit-line-clamp:16"><div class="body md">/);
  const strip = ui.newStrip([{ id: 'a1', kind: 'ask', text: 'A long ask', sent: ago(1), ask: true }]);
  assert.match(strip, /<div class="clamp"><div class="clamp-text" style="-webkit-line-clamp:8"><div class="new-msg md">/);
  assert.equal((thread.match(/data-clamp-toggle/g) || []).length, 1);
  const css = boardCss;
  assert.match(css, /\.clamp-text \{ display: -webkit-box; -webkit-box-orient: vertical; overflow: hidden/);
  assert.match(css, /\.clamp\.overflows \.clamp-toggle \{ display: block/);
});

// docs/adr/2026-12-05-0723-a-reply-to-the-owners-answers-answers-every-note.md
test('a reply to answers draws every note as its own quote, each with its answer under it', () => {
  const md = 'Your notes, each answered:\n\n> just always do it\n\nNo setting.\n\n> n/a\n> no setting\n\nDropped.';
  const answer = (eventId, said, reply) => ({ ts: ago(2), who: 'love', via: 'questions', kind: 'owner-answer', eventId, state: 'replied', text: said, ...(reply ? { reply, replies: [reply] } : {}) });
  const html = ui.threadMessages([{ ...answer('a1', 'Q1'), answers: [answer('a1', 'Q1', { md, at: ago(1) }), answer('a2', 'Q2')] }]);
  assert.match(html.slice(html.indexOf('reply-msg')), /<blockquote><p>just always do it<\/p><\/blockquote>\s*<p>No setting\.<\/p>\s*<blockquote><p>n\/a<br>no setting<\/p><\/blockquote>\s*<p>Dropped\.<\/p>/);
  // A quote in a markdown box is drawn as one: ruled, indented and muted.
  const css = boardCss;
  const quote = css.split('\n').find((l) => l.startsWith(':is(.view-questions .ctx, .view-questions .opt .det, .md) blockquote {')) ?? '';
  assert.match(quote, /border-left: 2px solid var\(--line\)/);
  assert.match(quote, /padding: [^;]*8px/);
  assert.match(quote, /color: var\(--muted\)/);
});

test('a question shows who asked it, and a resolved one who resolved it, in small grey type; one with neither shows nothing', () => {
  const at = new Date(NOW - 3 * 3600_000).toISOString();
  const open = ui.questionCard({ ...question, askedBy: 'grill planner' });
  assert.match(open, /<span class="muted small">asked by grill planner<\/span>/);
  const resolved = ui.questionCard({ ...question, state: 'resolved', resolved: 'Kept it', resolved_at: at, answers: [], reask: null, askedBy: 'grill planner', resolvedBy: 'orchestrator' });
  assert.match(text(resolved), /asked by grill planner/);
  assert.match(text(resolved), /resolved by orchestrator/);
  assert.doesNotMatch(ui.questionCard(question), /asked by|resolved by/);
  // What an agent handed back opens from the words it resolved the question with.
  const ended = ui.questionCard({ ...question, state: 'resolved', resolved: 'Answered with the page "How it folds"', resolved_link: 'visuals/A1/how.html', resolved_at: at, answers: [], reask: null });
  assert.match(ended, /<a href="visuals\/A1\/how\.html">Answered with the page &quot;How it folds&quot; /);
});
