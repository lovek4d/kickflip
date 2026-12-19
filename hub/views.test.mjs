import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { miniDom } from '../board/mini-dom.mjs';
import { DEFAULTS, hold, flushAt } from './schedule.mjs';
import { durationEnd } from './duration.mjs';
import { hubView, settingsView, siteHealth, prEmojiView } from './views.mjs';
import { STANDARD_EMOJI } from './slack.mjs';
import { codexStatus } from '../shared/codex.mjs';
import { usageGate } from '../shared/usage-gate.mjs';

// The gate as readUsageGate reads it with no pause and a calm Mac, which every hub page carries.
const CALM_GATE = { pause_at: 90, state: 'normal', manual: null, window: null, used: null, resets_at: null, machine: { state: 'normal', reason: null } };

const t = (h, m = 0, day = 14, s = 0) => new Date(2026, 9, day, h, m, s);
const ON = { on: true, weekends_off: false, snoozed_until: null };
const notify = (s, n) => ({ ...s, notifications: { ...ON, ...n } });
const status = (now, s, count = 0) => ({ settings: s, hold: hold(now, s), count, nextFlushAt: count ? flushAt(now, s) : null });
const plain = (v) => JSON.parse(JSON.stringify(v));
// The hub views wait on ui.js waitOn and draw its BUSY; board/view.test.mjs tests how a waiting control looks.
// The sheets' header is the board's own (ui-sheet.js sheetHead), and so is how a live status is drawn
// (ui-progress-bar.js counted).
const SHARED = vm.createContext({ BoardUI: {} });
for (const file of ['ui-icon-text.js', 'ui-progress-bar.js', 'ui-sheet.js']) vm.runInContext(fs.readFileSync(new URL(`../board/public/${file}`, import.meta.url), 'utf8'), SHARED);
const { sheetHead, counted, withCount } = SHARED.BoardUI;
const BOARD_UI = { sheetHead, counted, withCount, header: () => '', BUSY: ' disabled aria-busy="true"', waitOn: (control, promise) => promise, onBackdrop: (ev, backdrop) => ev.target === backdrop, swipeToDismiss: () => () => {}, openSheet: (sheet) => sheet.showModal(), newStrip: () => '', heldAt: () => async () => false, pageCopy: { saveAnswer: async () => {} } };
// The hub page's outbox (view-hub.js) keeps its tasks in the page's store, their files in attach.js boxes.
const memoryStore = () => { const m = new Map(); return { get: (k, d) => (m.has(k) ? m.get(k) : d), set: (k, v) => m.set(k, v) }; };
const TOASTS = [];
const HUB_PAGE = () => ({ site: { root: '/_hub' }, store: memoryStore(), tick() {}, alive: () => true, toast: (text) => TOASTS.push(text) });
// hub-kit.js's surface with no save or load of its own; live(B, opts) gives a test the view's paint through heard(opts).
const kit = (heard, load = () => {}) => ({ device: () => ({ state: () => null }), holdUntilLive() {}, forms() {},
  answers: (B, opts) => ({ ...opts, offer: opts.paint, saving: () => false }), live: (B, opts) => { heard({ ...opts, paint: opts.answers.paint }); return load; } });
// Stands in for the real hub-kit.js's live alone: its views' saves stay real.
const heldLive = (context, heard, load = () => {}) => { context.HubKit.live = (B, opts) => { heard({ ...opts, paint: opts.answers.paint }); opts.linked?.(true); return load; }; };
const ATTACH = { onChange: () => () => {}, list: () => [], saved: () => null, restore() {} };
// The New task box's drafts (drafts.js), idle: board/view.test.mjs tests them.
const DRAFTS = { create: () => ({ take() {}, text: () => '', put() {}, send: async (id, ta, current, run) => run() }) };
const USABLE = { usable: true, reason: null, words: null, fix: null };
const NOT_INSTALLED = codexStatus({ installed: false });
const LOGGED_OUT = codexStatus({ installed: true, home: '/nonexistent' });

// docs/adr/2026-11-05-1849-pause-board-and-pause-hub-pause-new-work-by-hand.md
test("Pause hub offers the snooze picker's chips, Forever included, then says until when with Resume", () => {
  const now = t(10);
  const v = settingsView({ now, st: status(now, DEFAULTS) });
  const off = plain(v.pause);
  assert.deepEqual(off, { on: null, summary: 'Off', choices: [['1h', '1h', 'until 11:00am'], ['3h', '3h', 'until 1:00pm'], ['6h', '6h', 'until 4:00pm'], ['1d', '1d', 'until 10:00am tomorrow'], ['forever', 'Forever', 'until you resume']].map(([value, label, until]) => ({ value, label, until })) });
  const values = (choices) => choices.map((c) => [c.value, c.label]);
  assert.deepEqual(values(v.pause.choices), values(v.snooze.choices), 'the same set as Snooze');
  assert.deepEqual(plain(settingsView({ now, st: status(now, DEFAULTS), pausedUntil: t(13) }).pause), { on: { title: 'Paused until 1:00pm' }, summary: 'Paused until 1:00pm', choices: null });
  assert.deepEqual(plain(settingsView({ now, st: status(now, DEFAULTS), pausedUntil: 'forever' }).pause), { on: { title: 'Paused until you resume' }, summary: 'Paused · forever', choices: null });
});

// docs/adr/2026-11-27-1500-hub-settings-lists-and-cancels-every-reminder.md
test('Hub Settings words the Reminders sheet: a group per board, the timed ones as Hub, each with what Cancel posts, and a count for the row', () => {
  const now = t(10);
  const v = (reminders) => plain(settingsView({ now, st: status(now, DEFAULTS), reminders }).reminders);
  assert.deepEqual([v(undefined).summary, v(undefined).groups], ['', []]);
  const full = v({ boards: [{ route: 'alpha', title: 'Alpha', rows: [{ key: 'alpha/T-1', ref: '#12', title: 'one', when: 'every-stage' }, { key: 'alpha/T-2', ref: 'T-2', title: 'two', when: 'done' }] },
    { route: 'beta', title: 'Beta', rows: [{ key: 'beta/T-4', ref: 'T-4', title: 'four', when: 'needs-you' }] }],
    timed: [{ id: 'u1', at: t(16).toISOString(), text: 'call' }, { id: 'u2', at: t(9, 0, 15).toISOString(), text: 'renew' }] });
  assert.equal(full.summary, '5 reminders');
  assert.deepEqual(full.groups.map((g) => [g.title, g.rows.map((r) => [r.title, r.sub, r.cancel])]), [
    ['Alpha', [['#12 one', 'Every stage', { route: 'alpha', key: 'alpha/T-1' }], ['T-2 two', "When it's done", { route: 'alpha', key: 'alpha/T-2' }]]],
    ['Beta', [['T-4 four', 'When it needs you', { route: 'beta', key: 'beta/T-4' }]]],
    ['Hub', [['call', 'At 4:00pm', { id: 'u1' }], ['renew', 'At 9:00am tomorrow', { id: 'u2' }]]],
  ]);
  assert.equal(v({ boards: [], timed: [{ id: 'u1', at: t(16).toISOString(), text: 'call' }] }).summary, '1 reminder');
});

test('Hub Settings says whether pushes go, when a snooze ends and what each snooze choice would end at', () => {
  const now = t(10);
  const v = settingsView({ now, st: status(now, DEFAULTS), rules: [{ id: 'r1', text: 'Be brief' }] });
  assert.equal(v.snoozed, null);
  assert.deepEqual(plain(v.on), { on: true, sub: 'On. Turn off to drop every push, urgent ones too.',
    confirm: 'Turn off notifications? Every push is dropped until you turn them back on, urgent ones too. Needs you and the badge still update.' });
  assert.deepEqual(plain(v.weekends), { on: false, sub: 'Pushes wait over Saturday and Sunday until Monday. Urgent ones still go.' });
  assert.equal(v.nightly.summary, '2:00am');
  assert.deepEqual(plain(v.nightly.digest), { at: '09:00', title: 'Review digest time', sub: "Reviewers' weekday digest DMs go out from here." });
  assert.equal(v.device, 'pushes go out after each check');
  assert.deepEqual(v.snooze.choices.map((c) => [c.value, c.label, c.until]), [['1h', '1h', 'until 11:00am'], ['3h', '3h', 'until 1:00pm'], ['6h', '6h', 'until 4:00pm'],
    ['1d', '1d', 'until 10:00am tomorrow'], ['forever', 'Forever', 'until you end it']]);
  assert.equal(v.awake, undefined);
  assert.deepEqual(plain(v.rules), [{ id: 'r1', text: 'Be brief' }]);

  const snoozed = settingsView({ now, st: status(now, notify(DEFAULTS, { snoozed_until: t(12).toISOString() }), 2) });
  assert.deepEqual(plain(snoozed.snoozed), { title: 'Snoozed until 12:00pm', summary: 'Snoozed until 12:00pm' });
  assert.equal(snoozed.snooze, null);
  assert.equal(snoozed.device, 'snoozed until 12:00pm');
  assert.match(snoozed.on.confirm, / The 2 queued pushes are dropped now\. /);

  const forever = settingsView({ now, st: status(now, notify(DEFAULTS, { snoozed_until: 'forever' }), 2) });
  assert.deepEqual(plain(forever.snoozed), { title: 'Snoozed until you end it', summary: 'Snoozed · forever' });
  assert.equal(forever.snooze, null);
  assert.equal(forever.device, 'snoozed until you end it');

  const off = settingsView({ now, st: status(now, notify(DEFAULTS, { on: false, snoozed_until: t(12).toISOString() })) });
  assert.deepEqual([off.snoozed, off.snooze], [null, null]);
  assert.deepEqual([off.on.on, off.on.sub], [false, 'Off. Every push is dropped, urgent ones too. Needs you and the badge still update.']);
  assert.equal(off.device, 'notifications are off');
});

test("the hub page's Codex share says what each choice means while Codex is usable, why not and what to run while it isn't, and Hub Settings no longer carries it", () => {
  const now = t(10);
  const sidebar = { sites: [], hub: {}, notifications: {}, total: 0, usage: { claude: null, codex: null } };
  const view = (extra = {}) => hubView({ now, st: status(now, DEFAULTS), sidebar, rows: [], ...extra }).codex;
  const unusable = (v) => [v.usable, v.tag, v.share, v.choices.find((c) => c.on).value, v.description, v.fix];
  assert.deepEqual(unusable(view()), [false, 'not installed', 'off', 'off', "Codex isn't installed on the host.", process.platform === 'darwin' ? 'brew install --cask codex' : 'npm i -g @openai/codex']);
  assert.deepEqual(unusable(view({ codex: NOT_INSTALLED })), unusable(view()));
  assert.deepEqual(unusable(view({ codex: LOGGED_OUT })), [false, 'not logged in', 'off', 'off', "Codex isn't logged in on the host.", 'codex login']);
  const meanings = {
    always: 'Codex implements and reviews. Work pauses when it runs out.',
    auto: "Codex implements and reviews, and Claude takes over while it's out.",
    off: 'Claude implements and reviews.',
  };
  // The Claude model names who takes over: the forced model, or Claude under Auto.
  for (const [claudeModel, word] of [['opus', 'Opus'], ['sonnet', 'Sonnet'], ['auto', 'Claude']]) {
    assert.equal(view({ codexShare: 'auto', codex: USABLE, claudeModel }).description, `Codex implements and reviews, and ${word} takes over while it's out.`);
    assert.equal(view({ codexShare: 'off', codex: USABLE, claudeModel }).description, `${word} implements and reviews.`);
  }
  for (const [codexShare, description] of Object.entries(meanings)) {
    const v = view({ codexShare, codex: USABLE });
    assert.deepEqual([v.usable, v.tag, v.share, v.fix], [true, null, codexShare, null]);
    assert.deepEqual(v.choices.map((c) => [c.value, c.label, c.on]), [
      ['always', 'Always on', codexShare === 'always'], ['auto', 'Auto', codexShare === 'auto'], ['off', 'Off', codexShare === 'off'],
    ]);
    assert.equal(v.description, description);
  }
  const settings = settingsView({ now, st: status(now, DEFAULTS) });
  assert.deepEqual([settings.codex, settings.codexShare], [undefined, undefined]);
});

test('Hub settings modals keep summaries, turn this device on, snooze inline through one duration picker and Linear and Slack keys in modals with no summary rows, with no Codex share row or modal', async () => {
  const document = { documentElement: { dataset: {} } };
  const listeners = [];
  const { Element } = miniDom(class {
    addEventListener(type, fn) { listeners.push({ target: this, type, fn }); }
    removeEventListener(type, fn) { listeners.splice(listeners.findIndex((l) => l.target === this && l.type === type && l.fn === fn), 1); }
  }, document);
  const root = new Element('div');
  document.body = root;
  const posts = [];
  const now = t(10);
  let linear = { set: false };
  let slack = {};
  let checked = null;
  let pausedUntil = null;
  let reminders = { boards: [{ route: 'alpha', title: 'Alpha', rows: [{ key: 'alpha/T-1', ref: 'T-1', title: 'one', when: 'done' }] }], timed: [{ id: 'u1', at: t(16).toISOString(), text: 'call' }] };
  const overnight = [{ id: 'wake', title: 'Daily wake', icon: 'calendar', does: (w) => `Wakes every board once at ${w.at}.`, on: true, last: { at: t(8).toISOString(), failed: 'failed on alpha', href: '/alpha/' } }];
  let picks = {};
  const slackEmoji = () => ({ picks, signOff: 'skateboard', line: '_- written by Claude Opus :skateboard:_' });
  const data = (notifications = ON) => ({ ...settingsView({ now, st: status(now, notify(DEFAULTS, notifications)), linear, slack, slackEmoji: slackEmoji(), pausedUntil, overnight, reminders }), reviewers: [] });
  let confirmed = false;
  let live;
  let subscribed = false;
  let requested = false;
  let sidebarChanges = 0;
  const subscription = { toJSON: () => ({ endpoint: 'https://push.example/device' }) };
  const registration = { pushManager: {
    getSubscription: async () => subscribed ? subscription : null,
    subscribe: async () => { subscribed = true; return subscription; },
  } };
  const context = vm.createContext({
    URL, URLSearchParams, document,
    Date: class extends Date { static now() { return now.getTime(); } },
    location: new URL('https://mac.ts.net/_hub/'), history: { replaceState() {} },
    BoardDialogs: { fitSheet: () => () => {}, confirm: async () => confirmed }, BoardUI: { ...BOARD_UI },
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    navigator: { userAgent: 'Mac', serviceWorker: { getRegistration: async () => registration, register: async () => registration, ready: Promise.resolve(registration) } },
    PushManager: class {},
    Notification: { permission: 'default', requestPermission: () => { requested = true; return Promise.resolve('granted'); } },
    FormData: class {
      constructor(form) { this.form = form; }
      *[Symbol.iterator]() { for (const el of this.form.querySelectorAll('input[name]')) if (el.getAttribute('type') !== 'checkbox' || el.hasAttribute('checked')) yield [el.getAttribute('name'), el.value]; }
    },
    BoardNewTask: { markup: () => '', wire() {} }, BoardAttach: ATTACH, BoardDrafts: DRAFTS, BoardView: { page: (root, site, run) => { const B = { ...HUB_PAGE(), root,$: (s) => root.querySelector(s), alive: () => true, atUnmount() {}, on: (target, type, fn) => listeners.push({ target, type, fn }) }; run(B); return B; } },
    RulesEditor: { mount: () => ({ set() {} }) },
    fetch: async (url, opts) => {
      posts.push({ url, opts });
      if (url === '/_hub/push/key') return { json: async () => ({ key: 'AQID' }) };
      if (url === '/_hub/push/subscribe') return { json: async () => ({ ok: true }) };
      if (url === '/_hub/settings/linear') {
        await checked?.promise;
        linear = opts.body.has('remove') ? { set: false } : opts.body.get('key') === 'bad' ? { set: true, refused: true } : { set: true, workspace: 'Acme', url_key: 'acme' };
        return { ok: true, json: async () => data() };
      }
      if (url === '/_hub/settings/slack-emoji') {
        picks = { ...picks, [opts.body.get('state')]: opts.body.get('emoji') };
        return { ok: true, json: async () => prEmojiView(slackEmoji()) };
      }
      if (url === '/_hub/settings/notifications') {
        const choice = opts.body.get('snooze');
        const end = choice === 'off' ? null : durationEnd(now, choice);
        return { ok: true, json: async () => data({ ...ON, snoozed_until: end === 'forever' ? end : end?.toISOString() || null }) };
      }
      if (url === '/_hub/settings/reminders') {
        const [id, key] = [opts.body.get('id'), opts.body.get('key')];
        reminders = { boards: reminders.boards.map((b) => ({ ...b, rows: b.rows.filter((r) => r.key !== key) })).filter((b) => b.rows.length), timed: reminders.timed.filter((r) => r.id !== id) };
        return { ok: true, json: async () => data() };
      }
      if (url === '/_hub/settings/slack-retry') {
        slack = { answered_at: now.toISOString() };
        return { ok: true, json: async () => data() };
      }
      if (url === '/_hub/settings/hub-pause') {
        const choice = opts.body.get('pause');
        pausedUntil = choice === 'off' ? null : durationEnd(now, choice);
        return { ok: true, json: async () => data() };
      }
      return { ok: false, json: async () => ({}) };
    },
  });
  for (const file of ['ui-hub.js', 'ui-page-header.js', 'hub-kit.js', 'linear-key.js', 'standard-emoji.js', 'slack-emoji.js', 'hub-reviewers.js', 'router.js', 'view-hub-settings.js']) {
    vm.runInContext(fs.readFileSync(new URL(`../board/public/${file}`, import.meta.url), 'utf8'), context);
  }
  heldLive(context, (opts) => { live = opts; });
  const view = context.HubSettings;
  root.innerHTML = view.markup();
  context.window = context;
  assert.equal(root.querySelectorAll('details').length, 0);
  const B = view.create(root, '/_hub', { view: { hash: '#rules' }, sidebarChanged: () => sidebarChanges++ });
  live.paint(data());
  await new Promise((r) => setImmediate(r));
  const modal = root.querySelector('#hubSettingsModal');
  assert.equal(modal.open, true);
  assert.equal(root.querySelector('#hubSettingsTitle').textContent, 'Rules for every board');
  assert.equal(root.querySelectorAll('[data-summary]').length, 7);
  assert.equal(root.querySelector('[data-summary="reviewers"]').textContent, 'No reviewers yet');
  const rulesBox = root.querySelector('#hubRules');
  rulesBox.setAttribute('data-dirty', '');
  live.paint(data());
  assert.equal(root.querySelector('#hubRules'), rulesBox);
  assert.equal(await B.openSettings({ hash: '#notifications' }), false);
  rulesBox.removeAttribute('data-dirty');
  await B.openSettings({ hash: '#notifications' });
  assert.deepEqual(root.querySelectorAll('.hub-setting .title').map((h) => h.textContent), ['Pause hub', 'Devices', 'Notifications', 'Overnight work', 'Rules for every board', 'Reviewers', 'Closed boards', 'Polls']);
  assert.deepEqual(root.querySelectorAll('form input[name="set"]').map((input) => input.value), ['on', 'weekends']);
  assert.deepEqual(root.querySelectorAll('.dur-choices button').map((b) => b.textContent), ['1h', '3h', '6h', '1d', 'Forever']);
  assert.equal(root.querySelector('.dur-custom .btn').textContent, 'Custom');
  assert.equal(root.querySelectorAll('dialog').length, 4, 'the settings modal, and the Reminders, closed board and Delete sheets in it');
  assert.equal(modal.open, true);
  assert.doesNotMatch(modal.textContent, /Pushes wait, then go|Turn off to drop|unlocked and used/);
  const enable = root.querySelector('[data-device="on"]');
  assert.equal(enable.textContent, 'Turn on');
  for (const l of listeners.filter((l) => l.target === root && l.type === 'click')) l.fn({ target: enable });
  assert.equal(requested, true);
  await new Promise((r) => setImmediate(r));
  assert.equal(subscribed, true);
  assert.equal(sidebarChanges, 1);
  assert.equal(root.querySelector('[data-device="test"]').textContent, 'Test');
  assert.equal(root.querySelector('#push .val').textContent, 'On');
  assert.ok(posts.some(({ url, opts }) => url === '/_hub/push/subscribe' && JSON.parse(opts.body).endpoint === 'https://push.example/device'));
  const submitForm = (form, button) => listeners.find((l) => l.target === root && l.type === 'submit').fn({ target: form,
    submitter: button && { name: button.getAttribute('name'), value: button.value }, preventDefault() {} });
  // docs/adr/2026-12-17-0500-no-board-pushes-when-it-goes-idle.md: Notifications has no idle row.
  assert.equal(root.querySelector('form[action="/_hub/settings/idle-notification"]'), null);
  // docs/adr/2026-12-17-2340-no-push-fires-on-time-passing-alone.md: nor a Push after N minutes row.
  assert.equal(root.querySelector('form[action="/_hub/settings/push-minutes"]'), null);
  // docs/adr/2026-12-05-1732-the-alerts-switches-and-silent-pushes-are-gone.md
  assert.deepEqual([root.querySelector('[data-alerts-open]'), root.querySelector('#alertsSheet')], [null, null]);
  // docs/adr/2026-11-27-1500-hub-settings-lists-and-cancels-every-reminder.md
  const remindersRow = root.querySelector('[data-reminders-open]');
  assert.deepEqual([remindersRow.querySelector('.title').textContent, remindersRow.querySelector('.sub').textContent], ['Reminders', '2 reminders']);
  const remindersSheet = root.querySelector('#remindersSheet');
  for (const l of listeners.filter((l) => l.target === root && l.type === 'click')) l.fn({ target: remindersRow });
  assert.deepEqual([remindersSheet.open, modal.open], [true, true], 'the Reminders sheet stacks on Notifications');
  assert.deepEqual(remindersSheet.querySelectorAll('.label').map((el) => el.textContent), ['Alpha', 'Hub']);
  assert.deepEqual(remindersSheet.querySelectorAll('form .title').map((el) => el.textContent), ['T-1 one', 'call']);
  await submitForm(remindersSheet.querySelectorAll('form')[0]);
  assert.deepEqual([posts.at(-1).url, posts.at(-1).opts.body.toString()], ['/_hub/settings/reminders', 'route=alpha&key=alpha%2FT-1']);
  assert.deepEqual(remindersSheet.querySelectorAll('form .title').map((el) => el.textContent), ['call'], 'Cancel takes the row off');
  await submitForm(remindersSheet.querySelectorAll('form')[0]);
  assert.deepEqual([posts.at(-1).opts.body.toString(), remindersSheet.querySelector('.note b').textContent, root.querySelector('[data-reminders-open] .sub')], ['id=u1', 'No reminders', null]);
  assert.deepEqual([remindersSheet.open, modal.open], [true, true]);
  const endSnooze = async () => {
    assert.equal(root.querySelector('.dur-chips'), null);
    const form = root.querySelector('.dur-on form');
    assert.equal(form.querySelector('button').textContent, 'End');
    await submitForm(form, form.querySelector('button'));
    assert.ok(root.querySelector('.dur-chips'));
  };
  for (const choice of ['1h', '3h', '6h', '1d', 'forever']) {
    const form = root.querySelector('.dur-choices');
    await submitForm(form, form.querySelector(`button[value="${choice}"]`));
    assert.equal(posts.at(-1).opts.body.toString(), `snooze=${choice}`);
    assert.match(root.querySelector('.dur-on .title').textContent, /^Snoozed until /);
    assert.match(root.querySelector('[data-summary=notifications]').textContent, /Snoozed (until|· forever)/);
    assert.equal(modal.open, true);
    await endSnooze();
  }
  const input = root.querySelector('[data-dur-at]');
  assert.equal(input.value, '2026-10-14T11:00');
  assert.equal(input.min, '2026-10-14T10:01');
  assert.equal(new Date(input.max) - now, 30 * 86_400_000);
  input.form = root.querySelector('.dur-custom');
  input.checkValidity = () => true;
  let saving;
  input.form.requestSubmit = () => { saving = submitForm(input.form); };
  input.value = '2026-10-15T15:30';
  input.focus();
  const beforeCustom = posts.length;
  for (const l of listeners.filter((l) => l.target === root && l.type === 'change')) await l.fn({ target: input });
  assert.equal(posts.length, beforeCustom, 'spinning the wheel does not submit or tear down the picker');
  assert.equal(root.querySelector('[data-dur-at]'), input);
  document.activeElement = null;
  for (const l of listeners.filter((l) => l.target === root && l.type === 'focusout')) l.fn({ target: input });
  await saving;
  assert.equal(posts.at(-1).opts.body.get('snooze'), t(15, 30, 15).toISOString());
  assert.equal(root.querySelector('.dur-on .title').textContent, 'Snoozed until 3:30pm tomorrow');
  await endSnooze();
  const suggestedInput = root.querySelector('[data-dur-at]');
  const suggested = suggestedInput.value;
  suggestedInput.form = root.querySelector('.dur-custom');
  suggestedInput.checkValidity = () => true;
  suggestedInput.form.requestSubmit = () => { saving = submitForm(suggestedInput.form); };
  const beforeSuggested = posts.length;
  suggestedInput.focus();
  document.activeElement = null;
  for (const l of listeners.filter((l) => l.target === root && l.type === 'focusout')) l.fn({ target: suggestedInput });
  assert.equal(posts.length, beforeSuggested, 'tabbing through the suggested time does not snooze');
  for (const l of listeners.filter((l) => l.target === root && l.type === 'click')) l.fn({ target: suggestedInput });
  document.activeElement = null;
  for (const l of listeners.filter((l) => l.target === root && l.type === 'focusout')) l.fn({ target: suggestedInput });
  for (const l of listeners.filter((l) => l.target === root && l.type === 'change')) l.fn({ target: suggestedInput });
  await saving;
  assert.equal(posts.length, beforeSuggested + 1);
  assert.equal(posts.at(-1).opts.body.get('snooze'), new Date(suggested).toISOString());
  assert.match(root.querySelector('.dur-on .title').textContent, /^Snoozed until /);
  await endSnooze();
  const chipInput = root.querySelector('[data-dur-at]');
  chipInput.form = root.querySelector('.dur-custom');
  chipInput.checkValidity = () => true;
  saving = null;
  chipInput.form.requestSubmit = () => { saving = submitForm(chipInput.form); };
  const chipForm = root.querySelector('.dur-choices');
  const chip = chipForm.querySelector('button[value="3h"]');
  const beforeChip = posts.length;
  for (const l of listeners.filter((l) => l.target === root && l.type === 'click')) l.fn({ target: chipInput });
  for (const l of listeners.filter((l) => l.target === root && l.type === 'pointerdown')) l.fn({ target: chip });
  document.activeElement = null;
  for (const l of listeners.filter((l) => l.target === root && l.type === 'focusout')) l.fn({ target: chipInput });
  await Promise.all([saving, submitForm(chipForm, chip)]);
  assert.equal(posts.length, beforeChip + 1);
  assert.equal(posts.at(-1).opts.body.toString(), 'snooze=3h');
  await endSnooze();
  assert.equal(root.querySelector('[data-summary="nightly"]').textContent, '2:00am');
  // [One nightly time replaces quiet hours, and pushes go only unseen](../docs/adr/2026-12-09-0514-one-nightly-time-replaces-quiet-hours-and-pushes-go-only-unseen.md)
  await B.openSettings({ hash: '#quiet' });
  assert.equal(root.querySelector('#hubSettingsTitle').textContent, 'Overnight work', 'an old #quiet link opens Overnight work');
  assert.deepEqual(root.querySelectorAll('input[type="time"]').map((el) => [el.getAttribute('name'), el.value, el.hasAttribute('data-autosave'), el.closest('form').getAttribute('action')]),
    [['at', '02:00', true, '/_hub/settings/nightly'], ['at', '09:00', true, '/_hub/settings/digest']]);
  assert.match(root.querySelector('form[action="/_hub/settings/digest"]').textContent, /Review digest time.*Reviewers' weekday digest DMs go out from here\./);
  assert.equal(root.querySelector('input[name="set"][value="hold"]'), null);
  assert.equal(root.querySelector('.quiet-hint').textContent, "checks every minute while you're here, every 5 when away");
  assert.deepEqual(root.querySelectorAll('.setting-content .label').map((h) => h.textContent), ['Jobs']);
  assert.match(root.querySelector('.setting-content').textContent, /Nightly time.*Overnight work and the daily wake start here\./);
  const wakeForm = root.querySelector('input[name="job"][value="wake"]').closest('form');
  assert.equal(wakeForm.getAttribute('action'), '/_hub/settings/overnight');
  assert.match(wakeForm.textContent, /Daily wake.*Wakes every board once at 2:00am\..*Last run 8:00am · failed on alpha/);
  assert.equal(wakeForm.querySelector('.run.failed a').getAttribute('href'), '/alpha/');
  assert.equal(wakeForm.querySelector('input.toggle').hasAttribute('checked'), true);
  assert.equal(wakeForm.querySelector('input.toggle').hasAttribute('data-submit'), true);
  // docs/adr/2026-11-05-1849-pause-board-and-pause-hub-pause-new-work-by-hand.md
  assert.equal(root.querySelector('[data-summary="pause"]').textContent, 'Off');
  await B.openSettings({ hash: '#pause' });
  assert.equal(root.querySelector('#hubSettingsTitle').textContent, 'Pause hub');
  assert.match(root.querySelector('.setting-content').textContent, /No new builders, planners or pulls start on any board until then/);
  assert.deepEqual(root.querySelectorAll('.dur-choices button').map((b) => [b.textContent, b.getAttribute('name')]), [['1h', 'pause'], ['3h', 'pause'], ['6h', 'pause'], ['1d', 'pause'], ['Forever', 'pause']]);
  const pauseChips = root.querySelector('.dur-choices');
  await submitForm(pauseChips, pauseChips.querySelector('button[value="3h"]'));
  assert.deepEqual([posts.at(-1).url, posts.at(-1).opts.body.toString()], ['/_hub/settings/hub-pause', 'pause=3h']);
  assert.equal(root.querySelector('.dur-on .title').textContent, 'Paused until 1:00pm');
  assert.equal(root.querySelector('[data-summary="pause"]').textContent, 'Paused until 1:00pm');
  const resume = root.querySelector('.dur-on form');
  assert.equal(resume.querySelector('button').textContent, 'Resume');
  await submitForm(resume, resume.querySelector('button'));
  assert.equal(posts.at(-1).opts.body.toString(), 'pause=off');
  assert.equal(root.querySelector('[data-summary="pause"]').textContent, 'Off');
  await B.openSettings({ kind: 'hub' });
  assert.equal(root.querySelector('.dur-choices'), null);
  await B.openSettings({ hash: '#codex' });
  assert.equal(modal.open, false);
  assert.equal(root.querySelector('.segments'), null);
  assert.equal(modal.open, false);
  // Linear and Slack open from their Integrations rows (docs/adr/2026-11-09-2230-linear-and-slack-keys-open-in-modals-from-their-integrations-rows.md), with no summary row.
  assert.equal(root.querySelector('[data-summary="linear"]'), null);
  assert.equal(root.querySelector('[data-summary="slack"]'), null);
  await B.openSettings({ hash: '#linear' });
  assert.equal(modal.open, true);
  assert.equal(root.querySelector('#hubSettingsTitle').textContent, 'Linear');
  assert.equal(root.querySelector('#hubSettingsModal .sheet-head .muted').textContent, 'Integrations');
  const content = root.querySelector('.setting-content');
  assert.equal(root.querySelector('[data-linear-remove]'), null);
  assert.equal(root.querySelector('.lk-form button'), null);
  const fire = (target, type, extra = {}) => Promise.all(listeners.filter((l) => l.target === target && l.type === type).map((l) => l.fn({ target, preventDefault() {}, ...extra })));
  const settle = () => new Promise((r) => setImmediate(r));
  const keyLink = () => content.querySelector('a[href="https://linear.app/settings/account/security"]');
  assert.equal(keyLink().textContent, 'Linear › Settings › Security & access › Personal API keys');
  assert.match(content.textContent, /A board can pick Linear for its tickets only while this key works\./);
  checked = Promise.withResolvers();
  await fire(content, 'paste', { target: root.querySelector('#linearKey'), clipboardData: { getData: () => ' bad ' } });
  assert.equal(posts.at(-1).opts.body.toString(), 'key=bad');
  assert.match(content.textContent, /Checking the key with Linear…/);
  assert.equal(root.querySelector('#linearKey').disabled, true);
  const done = root.querySelector('.settings-footer [data-settings-dismiss]');
  assert.equal(done.getAttribute('aria-busy'), 'true');
  fire(root, 'click', { target: done });
  await settle();
  assert.equal(modal.open, true);
  checked.resolve();
  checked = null;
  await settle(); await settle();
  assert.equal(modal.open, false);
  assert.equal(done.getAttribute('aria-busy'), null);
  await B.openSettings({ hash: '#linear' });
  assert.match(content.textContent, /doesn’t work · Linear refused the key/);
  assert.ok(content.querySelector('a[href="https://linear.app/settings/account/security"]'));
  assert.ok(content.querySelector('[data-linear-remove]'));
  const keyInput = root.querySelector('#linearKey');
  keyInput.value = '';
  await fire(content, 'submit', { target: root.querySelector('.lk-form') });
  assert.equal(posts.at(-1).opts.body.toString(), 'key=bad');
  keyInput.value = 'lin_api_secret123';
  await fire(content, 'change', { target: keyInput });
  await settle();
  assert.equal(posts.at(-1).opts.body.toString(), 'key=lin_api_secret123');
  assert.match(content.textContent, /Acme workspace/);
  assert.equal(content.querySelector('a[href="https://linear.app/settings/account/security"]'), null);
  assert.doesNotMatch(root.innerHTML, /secret123/);
  confirmed = false;
  await fire(content, 'click', { target: content.querySelector('[data-linear-remove]') });
  assert.equal(posts.at(-1).opts.body.toString(), 'key=lin_api_secret123');
  confirmed = true;
  await fire(content, 'click', { target: content.querySelector('[data-linear-remove]') });
  await settle();
  assert.equal(posts.at(-1).opts.body.toString(), 'remove=1');
  assert.equal(content.querySelector('[data-linear-remove]'), null);

  // docs/adr/2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md: Slack is the connector's
  // state, with no token, then the reactions and signature.
  await B.openSettings({ hash: '#slack' });
  assert.equal(root.querySelector('#hubSettingsTitle').textContent, 'Slack');
  const slackSlot = root.querySelector('.setting-content');
  assert.match(slackSlot.querySelector('.slack-status').textContent, /Not reached yet\. The hub reaches Slack through Claude’s Slack connector, once a minute/);
  assert.equal(slackSlot.querySelector('.slack-status input'), null, 'no token to paste');
  // The emoji rows are there as the pane opens, from the settings data.
  assert.doesNotMatch(slackSlot.textContent, /Loading/);
  assert.equal(posts.some((p) => p.url.includes('slack-emoji')), false);
  assert.deepEqual(slackSlot.querySelectorAll('.slack-emoji .se-row .title').map((t) => t.textContent), ['Approved', 'Merged', 'Closed', 'Received', 'Thinking', 'Waiting on owner', 'Done', 'Signature']);
  assert.match(slackSlot.querySelector('.slack-emoji h2').textContent, /^Reactions and signature$/);
  // A saved name is still there when the pane reopens, before any refresh, and a refresh brings a name set elsewhere.
  const emoji = (kind) => root.querySelector(`[data-se="${kind}"]`);
  emoji('approved').value = 'tada';
  await fire(root.querySelector('.slack-emoji'), 'focusout', { target: emoji('approved') });
  await settle();
  await B.openSettings({ hash: '#linear' });
  await B.openSettings({ hash: '#slack' });
  assert.equal(emoji('approved').value, ':tada:');
  picks = { ...picks, merged: 'rocket' };
  live.paint(data());
  assert.equal(emoji('merged').value, ':rocket:');
  slack = { answered_at: t(9).toISOString(), failed_at: t(9, 30).toISOString(), error: 'not signed in' };
  assert.deepEqual([data().slack.refused, data().slack.down, data().slack.sub.split('. ')[0]], [true, 'doesn’t answer', 'not signed in']);
  slack = { ...slack, error: 'not-found' };
  assert.equal(data().slack.sub.split('. ')[0], 'Slack connector not found');
  slack = { answered_at: t(9, 45).toISOString(), read_at: t(9, 45).toISOString() };
  assert.match(data().slack.sub, /^Answers · DMs read /);
  // The runs of the last 24 hours (slack.mjs slackState's runs) read as a failure rate; an older run counts for none.
  const run = (hours, outcome) => ({ start: new Date(now.getTime() - hours * 3_600_000).toISOString(), outcome });
  const runs = [run(30, 'error'), run(20, 'unreachable'), run(10, 'error'), ...Array.from({ length: 38 }, () => run(1, 'ok'))];
  slack = { ...slack, runs };
  assert.match(data().slack.sub, /^Answers · DMs read [^.]+ · 2 of 40 runs failed in 24 hours \(5%\)\. /);
  assert.match(data().slack.summary, / · 2 of 40 runs failed in 24 hours \(5%\)$/);
  slack = { answered_at: t(9).toISOString(), failed_at: t(9, 30).toISOString(), error: 'not-found', runs };
  assert.match(data().slack.sub, /^Slack connector not found · 2 of 40 runs failed in 24 hours \(5%\)\. /);
  slack = { ...slack, runs: [] };
  assert.equal(data().slack.sub.split('. ')[0], 'Slack connector not found', 'no runs logged, no rate');
  assert.equal(data().slack.retry, false, 'two failures poll at the usual pace, so there is nothing to retry');

  // While the poll is backed off the pane says when it tries next, with Retry, which posts and paints the answer.
  slack = { failed_at: t(9, 55).toISOString(), down_since: t(9).toISOString(), pushed_at: t(9, 10).toISOString(), error: 'not-found', misses: 5 };
  assert.deepEqual([data().slack.retry, data().slack.sub.split('. ')[0]], [true, 'Slack connector not found · next try 10:03am']);
  live.paint(data());
  const retry = slackSlot.querySelector('.slack-status form[action="/_hub/settings/slack-retry"]');
  assert.equal(retry.querySelector('button').textContent, 'Retry');
  await fire(root, 'submit', { target: retry, submitter: retry.querySelector('button') });
  await settle();
  assert.equal(posts.at(-1).url, '/_hub/settings/slack-retry');
  assert.match(slackSlot.querySelector('.slack-status').textContent, /Answers/);
  assert.equal(slackSlot.querySelector('.slack-status form'), null);
});

test("the hub page lists Boards and Pages apart with each site's health and links, and says what the hub runs, polls and holds", () => {
  const now = t(19);
  const ok = (link) => ({ link, ok: true, state: 'ok', detail: '' });
  const rows = [
    { route: 'alpha', title: 'Alpha', state: 'up' }, { route: 'beta', title: 'Beta', state: 'up' },
    { route: 'gone', title: 'Gone', state: 'down' }, { route: 'learn', title: 'Learn', state: 'up' }, { route: 'new', title: 'New', state: 'starting' },
  ];
  const links = {
    alpha: [ok('github'), ok('events'), ok('wakes')],
    beta: [ok('github'), { link: 'events', ok: false, state: 'broken', detail: 'no watcher since 6:00pm' }, { link: 'wakes', ok: false, state: 'settling', detail: 'missed 9:00am' }],
  };
  const sidebar = {
    total: 3, sites: rows.map((r) => ({ route: r.route, board: ['alpha', 'beta', 'gone', 'new'].includes(r.route) })),
    hub: { tone: 'down', word: '1 site down', detail: '3 of 5 sites up · 1 link failing' }, notifications: { state: 'on', text: 'On' },
  };
  const v = hubView({ now, st: status(now, DEFAULTS, 1), sidebar, rows, links: new Map(Object.entries(links)), code: { running: 'abc', onDisk: 'abc' }, host: 'mac.ts.net', version: '0.4.2', rules: [{ text: 'a' }, { text: 'b' }] });
  assert.equal(v.version, '0.4.2');
  assert.deepEqual(v.groups.map((g) => [g.label, g.sites.map((s) => [s.route, s.tone, s.word, s.href])]), [
    ['Boards', [['alpha', 'ok', 'up · listening · every link passes', '/alpha/'], ['beta', 'wait', 'degraded · not listening', '/beta/'],
      ['gone', 'down', 'down · restarting', '/gone/'], ['new', 'wait', 'starting', '/new/']]],
    ['Pages', [['learn', 'ok', 'up', '/learn/']]],
  ]);
  assert.deepEqual(plain(v.groups[0].sites[1].lines), [{ link: 'events', detail: 'no watcher since 6:00pm' }, { link: 'wakes', detail: 'settling: missed 9:00am' }]);
  assert.match(v.groups[0].sites[0].icon, /^<span class="icon/);
  assert.deepEqual(plain(v.hub), { tone: 'down', word: '1 site down', detail: '3 of 5 sites up · 1 link failing · runs the code in its files (abc)', restart: false });
  const staleHub = { tone: 'wait', word: 'degraded', detail: '3 of 5 sites up · runs older code than its files; restart it' };
  assert.deepEqual(plain(hubView({ now, st: status(now, DEFAULTS), sidebar: { ...sidebar, hub: staleHub }, rows, code: { running: 'old', onDisk: 'abc' } }).hub), { ...staleHub, restart: true });
  assert.equal(v.polling, undefined);
  assert.deepEqual(plain(v.notifications), { on: true, text: 'On', device: 'pushes go out after each check' });
  assert.equal(v.hold, null);
  const held = (at, s) => plain(hubView({ now: at, st: status(at, s), sidebar, rows }).hold);
  assert.deepEqual(held(t(10), notify(DEFAULTS, { snoozed_until: t(15).toISOString() })), { text: 'Notifications snoozed until 3:00pm', end: true });
  assert.deepEqual(held(t(10), notify(DEFAULTS, { snoozed_until: 'forever' })), { text: 'Notifications snoozed until you end it', end: true });
  assert.deepEqual(plain(v.awake), { on: false, unsupported: null });
  assert.deepEqual(plain(hubView({ now, st: status(now, DEFAULTS), sidebar, rows, awake: { on: true, unsupported: null } }).awake), { on: true, unsupported: null });
  assert.deepEqual(held(t(12, 0, 17), notify(DEFAULTS, { weekends_off: true })), { text: 'Notifications held for the weekend until 12:00am Mon Oct 19', end: false });
  assert.equal(held(t(23), DEFAULTS), null, 'no hold by the time of day');
  assert.equal(held(t(10), notify(DEFAULTS, { on: false, snoozed_until: t(15).toISOString() })), null);
  assert.deepEqual([v.rules, v.host, v.total, v.empty], ['2 rules','mac.ts.net', 3, false]);
  const none = hubView({ now, st: status(now, DEFAULTS), sidebar: { ...sidebar, sites: [] }, rows: [] });
  assert.deepEqual([none.groups, none.empty, none.rules], [[], true, 'None yet']);
  assert.deepEqual(plain(siteHealth({ state: 'stopped' })), { tone: 'wait', word: 'stopped', since: null, lines: [] });
  assert.deepEqual(plain(siteHealth({ state: 'up' }, [ok('github'), { ...ok('events'), listen: 'asleep' }])), { tone: 'ok', word: 'up · asleep · every link passes', lines: [] });
  const since = '2026-10-14T09:00:00.000Z';
  assert.equal(siteHealth({ state: 'down', since }).since, since);
  const later = { link: 'github', ok: false, state: 'broken', detail: 'no answer', since: '2026-10-14T09:30:00.000Z' };
  const fetchFails = { link: 'repo-fetch', ok: false, state: 'broken', detail: "git can't reach origin", since };
  assert.equal(siteHealth({ state: 'up' }, [later, fetchFails, ok('events')]).since, since, 'from the first fault standing');
  assert.deepEqual(plain(siteHealth({ state: 'up' }, [ok('github'), fetchFails, ok('events')])),
    { tone: 'wait', word: 'degraded · listening', since, lines: [{ link: 'repo-fetch', detail: "git can't reach origin" }] });
  assert.deepEqual(plain(siteHealth({ state: 'up' }, [ok('github'), { ...fetchFails, state: 'settling' }, ok('events')])),
    { tone: 'wait', word: 'up · listening · 1 settling', since, lines: [{ link: 'repo-fetch', detail: "settling: git can't reach origin" }] });
});

test("a device that loses its push subscription tells the hub, which forgets it; one that has it is remembered", async () => {
  const posts = [];
  const store = new Map([['kickflip.push.endpoint', 'https://push.example/old']]);
  let current = null;
  let permission = 'default';
  const registration = { pushManager: { getSubscription: async () => current && { toJSON: () => ({ endpoint: current }) } } };
  const context = vm.createContext({
    navigator: { userAgent: 'Mac', serviceWorker: { getRegistration: async () => registration } },
    PushManager: class {},
    get Notification() { return { permission }; },
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
    fetch: async (url, opts) => { posts.push([url, JSON.parse(opts.body).endpoint]); return { json: async () => ({}) }; },
  });
  vm.runInContext(fs.readFileSync(new URL('../board/public/hub-kit.js', import.meta.url), 'utf8'), context);
  const B = { root: {}, alive: () => true, on() {} };
  const render = () => context.HubKit.device(B, { paint() {} }).ready;
  await render();
  assert.deepEqual(posts, [['/_hub/push/unsubscribe', 'https://push.example/old']]);
  assert.equal(store.has('kickflip.push.endpoint'), false);
  await render();
  assert.equal(posts.length, 1);
  current = 'https://push.example/new';
  await render();
  assert.deepEqual(posts.slice(1), [['/_hub/push/subscribe', 'https://push.example/new']]);
  assert.equal(store.get('kickflip.push.endpoint'), 'https://push.example/new');
  current = 'https://push.example/newer';
  await render();
  assert.deepEqual(posts.slice(2), [['/_hub/push/unsubscribe', 'https://push.example/new'], ['/_hub/push/subscribe', 'https://push.example/newer']]);
  permission = 'denied';
  await render();
  assert.deepEqual(posts.slice(4), [['/_hub/push/unsubscribe', 'https://push.example/newer']]);
  assert.equal(store.has('kickflip.push.endpoint'), false);
});

test('the hub page shows each session\'s remembered rules under its board, escaped and read-only', async () => {
  const document = { documentElement: { dataset: {} } };
  const { Element } = miniDom(class {}, document);
  const root = new Element('div');
  let live, loads = 0;
  const listeners = [], opened = [], ticks = [];
  const context = vm.createContext({
    navigator: {}, localStorage: { getItem: () => 'mine' },
    BoardNewTask: { markup: () => '', wire() {} }, BoardAttach: ATTACH, BoardDrafts: DRAFTS, BoardView: { page: (root, site, run) => run({ ...HUB_PAGE(), tick: (fn) => ticks.push(fn),$: (s) => root.querySelector(s), atUnmount() {}, on: (target, type, fn) => listeners.push({ target, type, fn }) }) },
    HubSettings: { create: () => ({ B: { openSettings: (...args) => opened.push(args) }, mount() {}, unmount() {} }) },
    BoardUI: { ...BOARD_UI, ago: (iso) => (Date.now() - Date.parse(iso) > 3600_000 ? '2h ago' : '5m ago') },
    PromptAnswers: { wire: () => ({ shows: () => true }) },
    HubKit: kit((opts) => { live = opts; }, () => { loads += 1; }),
  });
  for (const file of ['ui-sidebar.js', 'ui-hub.js', 'view-hub.js']) vm.runInContext(fs.readFileSync(new URL(`../board/public/${file}`, import.meta.url), 'utf8'), context);
  root.innerHTML = '<main><div class="hub-status"></div><section class="hub-settings"></section><div class="hub-foot"></div></main>';
  context.AppViews.hub.create(root, '/_hub', {});
  const now = t(19);
  const sessions = [{ session: 's-alpha', rules: ['Bash(echo "<img>")', 'Write(//r/a)', 'WebFetch(domain:docs.x.dev)'] }];
  const integrations = [
    { id: 'github', name: 'GitHub', ready: false, missing: "gh isn't logged in <img>", fix: { command: 'gh auth login <img>' }, waits: 'GitHub polling and PR reports wait on this.' },
    { id: 'codex', name: 'Codex', ready: true, detail: 'Installed and logged in <img>' },
    { id: 'linear', name: 'Linear', ready: false, missing: 'No Linear key set', keyButton: 'Add key', waits: null },
    { id: 'slack', name: 'Slack', ready: true, detail: 'Token set · Acme workspace, sending as love', keyButton: 'Configure', waits: null },
{ id: 'tailscale', name: 'Tailnet', ready: false, off: true, detail: 'The hub serves this host only', fix: { command: 'kickflip tailnet on' }, waits: null },
    { id: 'notifications', name: 'Notifications', ready: true, detail: 'Pushes on · 2 devices', devices: [
      { id: 'mine', kind: 'Mac', browser: 'Chrome', added: new Date(Date.now() - 2 * 3600_000).toISOString() },
      { id: 'other', kind: 'iPhone', browser: '', added: new Date(Date.now() - 5 * 60_000).toISOString() }] },
  ];
  const data = hubView({ now, st: status(now, DEFAULTS), integrations,
    sidebar: { pause: CALM_GATE, sites: [{ route: 'alpha', board: true }, { route: 'beta', board: true }], hub: { tone: 'wait', word: 'degraded', detail: '2 of 2 sites up · 1 link failing' }, notifications: {}, total: 0,
      usage: { claude: { at: now.toISOString(), five_hour: { used_percentage: 42, resets_at: t(20).toISOString(), state: 'live' }, seven_day: null }, codex: null } },
    rows: [{ route: 'alpha', title: 'Alpha', state: 'up' }, { route: 'beta', title: 'Beta', state: 'up' }], remembered: new Map([['alpha', sessions]]), code: { running: 'abc', onDisk: 'abc' },
  });
  assert.deepEqual(data.groups[0].sites.map((s) => s.remembered), [sessions, []]);
  live.paint({ ...data, version: '0.4.2', remembered: [{ session: 's-alone', rules: ['WebSearch'] }] });
  assert.equal(root.querySelector('.hub-foot footer .version').textContent, '0.4.2');
  assert.equal(root.querySelector('.hub-foot footer a[href="https://kickflip.sh"]').textContent, 'kickflip.sh');
  // Keep awake is a toggle row in Health under the machine row, and the Hub row no longer says Keeping awake.
  const healthGroup = root.querySelector('#keep-awake').parentNode;
  assert.deepEqual(healthGroup.querySelectorAll('.title').map((el) => el.textContent), ['Hub', 'Machine', 'Keep awake']);
  assert.match(healthGroup.querySelector('#keep-awake').textContent, /caffeinate -s.*only while it is on AC power/);
  assert.equal(healthGroup.querySelector('#keep-awake input.toggle').hasAttribute('checked'), false);
  live.paint({ ...data, awake: { on: true, unsupported: null } });
  assert.equal(root.querySelector('#keep-awake input.toggle').hasAttribute('checked'), true);
  assert.doesNotMatch(root.querySelector('.hub-status').textContent, /Keeping awake/);
  live.paint({ ...data, awake: { on: false, unsupported: 'macOS only · this host runs Linux' } });
  assert.equal(root.querySelector('input[name="keep_awake"]'), null);
  assert.match(root.querySelector('#keep-awake').textContent, /macOS only · this host runs Linux/);
  live.paint({ ...data, version: '0.4.2', remembered: [{ session: 's-alone', rules: ['WebSearch'] }] });
  const labels = root.querySelectorAll('.hub-status .label').map((el) => el.textContent);
  assert.equal(data.integrations, integrations);
  assert.deepEqual(labels.slice(0, 8), ['Usage', 'Board defaults', 'Autonomous', 'Capacity', 'Priority', 'Health', 'Integrations', 'Boards']);
  const label = root.querySelectorAll('.label').find((el) => el.textContent === 'Integrations');
  const group = label.nextSibling;
  assert.deepEqual(group.querySelectorAll('.title').map((el) => el.textContent), ['GitHub', 'Codex', 'Linear', 'Slack', 'Tailnet', 'Notifications']);
  const [github, codex, linear, slack, tailnet, notifications] = group.querySelectorAll('.row');
  // The tailnet while it's off: grey, off, with the command that turns it on and nothing waiting.
  assert.equal(tailnet.querySelector('.st.off').textContent, 'off');
  assert.equal(tailnet.querySelector('.st.wait'), null);
  assert.match(tailnet.textContent, /The hub serves this host only/);
  assert.equal(tailnet.querySelector('code').textContent, 'kickflip tailnet on');
  assert.equal(tailnet.querySelector('.rd-waits'), null);
  assert.match(tailnet.querySelector('.icon').getAttribute('style'), /var\(--color-quiet\)/);
  assert.equal(github.querySelector('.st.wait').textContent, 'not ready');
  assert.match(github.textContent, /gh isn't logged in <img>/);
  assert.equal(github.querySelector('code').textContent, 'gh auth login <img>');
  assert.equal(github.querySelector('.rd-waits').textContent, integrations[0].waits);
  assert.match(github.querySelector('.icon').getAttribute('style'), /var\(--color-notice\)/);
  assert.equal(linear.querySelector('.rd-waits'), null);
  assert.equal(codex.querySelector('.st.ok').textContent, 'ready');
  assert.match(codex.textContent, /Installed and logged in <img>/);
  assert.match(codex.querySelector('.icon').getAttribute('style'), /var\(--color-quiet\)/);
  // Linear's and Slack's rows end in a button that opens their key modal, whichever state they are in.
  assert.equal(linear.querySelector('[data-settings-open="linear"]').textContent, 'Add key');
  assert.equal(slack.querySelector('[data-settings-open="slack"]').textContent, 'Configure');
  assert.equal(slack.querySelector('.rd-waits'), null);
  assert.equal(linear.querySelector('.rd-fix'), null);
  assert.equal(github.querySelector('[data-settings-open]'), null);
  const link = linear.querySelector('[data-settings-open="linear"]');
  listeners.find((l) => l.target === root.querySelector('.hub-status') && l.type === 'click').fn({ target: link });
  assert.deepEqual(plain(opened[0][0]), { hash: '#linear' });
  assert.equal(opened[0][1], link);
  assert.deepEqual(notifications.querySelectorAll('.rd-device').map((el) => el.textContent), ['Mac · Chrome · seen 2h ago · this device Remove', 'iPhone · seen 5m ago Remove']);
  assert.equal(codex.querySelector('.rd-device'), null);
  const posts = [];
  context.fetch = async (url, opts) => { posts.push([url, JSON.parse(opts.body)]); return { ok: true }; };
  listeners.find((l) => l.target === root.querySelector('.hub-status') && l.type === 'click').fn({ target: notifications.querySelectorAll('[data-forget-device]')[1] });
  assert.deepEqual(posts, [['/_hub/push/forget', { id: 'other' }]]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(loads, 1);
  const health = root.querySelector('.hub-status .st.wait');
  assert.deepEqual([health.tagName, health.textContent, health.getAttribute('class')], ['SPAN', 'degraded', 'st wait']);
  assert.equal(root.querySelector('[data-jump]'), null);
  assert.equal(group.querySelector('img'), null);
  const note = group.nextSibling.nodeType === 3 ? group.nextSibling.nextSibling : group.nextSibling;
  assert.equal(note.textContent, 'A feature that needs an integration stays off until it’s ready, and says why.');
  assert.match(root.querySelector('.usage').textContent, /Claude.*5-hour.*42%/);
  assert.equal(root.querySelector('.usage').querySelectorAll('details, dialog').length, 0);
  assert.ok(root.querySelector('.usage [aria-label="Codex share"]').querySelectorAll('button').every((el) => el.hasAttribute('disabled')));
  const lists = root.querySelectorAll('.remembered');
  assert.equal(lists.length, 2);
  assert.match(lists[0].textContent, /Always allow · session s-alpha/);
  assert.deepEqual(lists[0].querySelectorAll('li code').map((el) => el.textContent), sessions[0].rules);
  assert.equal(lists[0].previousSibling.getAttribute('href'), '/alpha/');
  assert.equal(lists[0].querySelectorAll('a, button, input').length, 0);
  assert.equal(lists[0].querySelector('img'), null);
  assert.match(lists[1].textContent, /s-alone.*WebSearch/);
  live.paint({ ...data, groups: data.groups.map((g) => ({ ...g, sites: g.sites.map((s) => ({ ...s, remembered: [] })) })) });
  assert.equal(root.querySelector('.remembered'), null);
  // docs/adr/2026-11-09-1626-gh-refuses-while-githubs-hourly-limit-holds.md: while GitHub's limit holds, the row is red,
  // rate limited with its reset and the waits line, and no fix.
  live.paint({ ...data, version: '0.4.2', integrations: [{ ...integrations[0], fix: undefined, limited: true, missing: 'resets at 3:12pm' }, ...integrations.slice(1)] });
  const limited = root.querySelectorAll('.label').find((el) => el.textContent === 'Integrations').nextSibling.querySelector('.row');
  assert.equal(limited.querySelector('.st.down').textContent, 'rate limited');
  assert.equal(limited.querySelector('.st.wait'), null);
  assert.match(limited.textContent, /rate limited · resets at 3:12pm/);
  assert.equal(limited.querySelector('.rd-waits').textContent, integrations[0].waits);
  assert.match(limited.querySelector('.icon').getAttribute('style'), /var\(--color-danger\)/);
  // A board's restart line sends when it happened; the page words it and counts it on from that time.
  const restartedAt = new Date(Date.now() - 5 * 60_000).toISOString();
  const [first, ...others] = data.groups[0].sites;
  live.paint({ ...data, groups: [{ ...data.groups[0], sites: [{ ...first, lines: [{ link: 'restarted', detail: 'the session', at: restartedAt, why: 'not listening' }] }, ...others] }] });
  const age = root.querySelector('.links [data-ago]');
  assert.equal(age.dataset.ago, restartedAt);
  assert.equal(age.parentNode.textContent, 'restarted the session 5m ago: not listening');
  age.textContent = 'stale';
  ticks.forEach((fn) => fn());
  assert.equal(age.textContent, '5m ago', 'the page tick words it again from its time');
});

// docs/adr/2026-11-03-1638-the-hub-restarts-itself-from-its-stale-code-notice.md
test("the hub's runs-older-code notice jumps to Restart hub, which confirms, waits with its spinner through the hub's answer and restart, and reloads once the hub answers with its new code", async () => {
  const document = { documentElement: { dataset: {} } };
  const { Element } = miniDom(class {}, document);
  const root = new Element('div');
  let live, confirmed = true, reloads = 0;
  const listeners = [], asked = [], requests = [];
  // Each request waits for the test to answer it.
  const answers = [];
  const answer = (status, body, code) => answers.shift()({ ok: status < 400, status, json: async () => body, headers: { get: (k) => (k === 'x-hub-code' ? code : null) } });
  const context = vm.createContext({
    navigator: {},
    setTimeout: (fn) => Promise.resolve().then(fn),
    BoardNewTask: { markup: () => '', wire() {} }, BoardAttach: ATTACH, BoardDrafts: DRAFTS, BoardView: { page: (root, site, run) => run({ ...HUB_PAGE(),$: (s) => root.querySelector(s), alive: () => true, atUnmount() {}, on: (target, type, fn) => listeners.push({ target, type, fn }) }) },
    BoardDialogs: { confirm: async (text) => { asked.push(text); return confirmed; } },
    AppShell: { reload: () => { reloads++; } },
    fetch: (url, init = {}) => { requests.push([url, init.method || 'GET', init.body]); return new Promise((resolve) => answers.push(resolve)); },
    HubSettings: { create: () => ({ B: {}, mount() {}, unmount() {} }) },
    BoardUI: { ...BOARD_UI },
    PromptAnswers: { wire: () => ({ shows: () => true }) },
    HubKit: kit((opts) => { live = opts; }),
  });
  for (const file of ['ui-sidebar.js', 'ui-hub.js', 'view-hub.js']) vm.runInContext(fs.readFileSync(new URL(`../board/public/${file}`, import.meta.url), 'utf8'), context);
  root.innerHTML = '<main><div class="hub-status"></div><section class="hub-settings"></section><div class="hub-foot"></div></main>';
  document.body = root;
  context.AppViews.hub.create(root, '/_hub', {});
  const now = t(19);
  const view = (code) => hubView({ now, st: status(now, DEFAULTS), rows: [], code,
    sidebar: { pause: CALM_GATE, sites: [], hub: { tone: 'wait', word: 'degraded', detail: '0 of 0 sites up · runs older code than its files; restart it' }, notifications: {}, total: 0 } });
  const click = (target) => listeners.find((l) => l.target === root.querySelector('.hub-status') && l.type === 'click').fn({ target });
  const settle = () => new Promise((resolve) => setImmediate(resolve));

  live.paint(view({ running: 'abc', onDisk: 'abc' }));
  assert.equal(root.querySelector('[data-restart-hub]'), null);
  assert.equal(root.querySelector('[data-jump]'), null);
  assert.equal(root.querySelector('.hub-status .st.wait').tagName, 'SPAN', 'degraded for another reason is plain text');

  live.paint(view({ running: 'old', onDisk: 'abc' }));
  const notice = root.querySelector('.hub-status button.st');
  assert.equal(notice.textContent, 'degraded');
  assert.equal(root.querySelector('[data-jump]'), null);
  const button = root.querySelector('#restart-hub');
  assert.equal(button.textContent, 'Restart hub');
  assert.deepEqual(requests, []);

  confirmed = false;
  click(notice);
  await settle();
  assert.equal(asked.length, 1);
  assert.match(asked[0], /Restart the hub\?$/);
  assert.deepEqual(requests, []);

  confirmed = true;
  click(root.querySelector('#restart-hub'));
  await settle();
  assert.deepEqual(requests, [['/_hub/restart-hub', 'POST', '{}']]);
  const waits = () => { const b = root.querySelector('#restart-hub'); return [b.textContent, b.hasAttribute('disabled'), b.getAttribute('aria-busy')]; };
  assert.deepEqual(waits(), ['Restart hub', true, 'true']);
  assert.equal(root.querySelector('.hub-status button.st').hasAttribute('disabled'), true);

  // A refusal says why, and the button comes back.
  answer(409, { error: 'The hub is already restarting.' }, 'old');
  await settle();
  assert.equal(root.querySelector('[role="alert"]').textContent, 'The hub is already restarting.');
  assert.deepEqual(waits(), ['Restart hub', false, null]);

  click(root.querySelector('#restart-hub'));
  await settle();
  answer(200, { restarting: true, command: 'launchctl kickstart -k gui/$(id -u)/local.claude.kickflip-hub' }, 'old');
  await settle();
  assert.deepEqual(waits(), ['Restart hub', true, 'true'], 'Restart hub keeps waiting while the hub is down');
  assert.deepEqual(requests.at(-1), ['/_hub/api/hub', 'GET', undefined]);
  answers.shift()(Promise.reject(new Error('down')));
  await settle();
  answer(200, view({ running: 'old', onDisk: 'abc' }), 'old');
  await settle();
  assert.equal(reloads, 0);
  answer(200, view({ running: 'abc', onDisk: 'abc' }), 'abc');
  await settle();
  assert.equal(reloads, 1);
});

test("the hub page's Usage card opens Codex's block with Codex share, bars under it unless Off, greys it out while Codex isn't usable, and saves each choice or shows a refusal", async () => {
  const document = { documentElement: { dataset: {} } };
  const { Element } = miniDom(class {}, document);
  const root = new Element('div');
  const listeners = [];
  const posts = [];
  let live;
  let refused = false;
  let sidebarChanges = 0;
  const now = t(19);
  const reading = { at: now.toISOString(), five_hour: { used_percentage: 42, resets_at: t(20).toISOString(), state: 'live' }, seven_day: null };
  const hub = (codexShare, codex = USABLE) => plain(hubView({ now, st: status(now, DEFAULTS), rows: [], codexShare, codex,
    sidebar: { pause: CALM_GATE, sites: [], hub: {}, notifications: {}, total: 0, usage: { claude: reading, codex: codex.usable && codexShare !== 'off' ? reading : null } } }));
  const context = vm.createContext({
    URLSearchParams, document, navigator: {},
    FormData: class { *[Symbol.iterator]() {} },
    BoardNewTask: { markup: () => '', wire() {} }, BoardAttach: ATTACH, BoardDrafts: DRAFTS, BoardView: { page: (root, site, run) => run({ ...HUB_PAGE(),root, $: (s) => root.querySelector(s), alive: () => true, atUnmount() {}, on: (target, type, fn) => listeners.push({ target, type, fn }) }) },
    HubSettings: { create: () => ({ B: {}, mount() {}, unmount() {} }) },
    BoardUI: { ...BOARD_UI },
    PromptAnswers: { wire: () => ({ shows: () => true }) },
    fetch: async (url, opts) => {
      posts.push({ url, opts });
      return { ok: !refused, json: async () => refused ? { error: 'codex-share takes auto, always, or off' } : hub(opts.body.get('value')) };
    },
  });
  for (const file of ['ui-sidebar.js', 'ui-hub.js', 'hub-kit.js', 'view-hub.js']) vm.runInContext(fs.readFileSync(new URL(`../board/public/${file}`, import.meta.url), 'utf8'), context);
  heldLive(context, (opts) => { live = opts; });
  root.innerHTML = '<main><div class="hub-status"></div><section class="hub-settings"></section><div class="hub-foot"></div></main>';
  context.AppViews.hub.create(root, '/_hub', { sidebarChanged: () => sidebarChanges++ });
  const codex = () => root.querySelectorAll('.usage .u-block').at(-1);
  const selected = () => codex().querySelector('.segments button[aria-pressed="true"]').value;
  const submit = (value) => {
    const form = codex().querySelector('.segments');
    const button = form.querySelector(`button[value="${value}"]`);
    return listeners.find((l) => l.target === root && l.type === 'submit').fn({ target: form,
      submitter: { name: button.getAttribute('name'), value: button.value }, preventDefault() {} });
  };

  for (const [status, tag, words, fix] of [
    [NOT_INSTALLED, 'not installed', "Codex isn't installed on the host.", process.platform === 'darwin' ? 'brew install --cask codex' : 'npm i -g @openai/codex'],
    [LOGGED_OUT, 'not logged in', "Codex isn't logged in on the host.", 'codex login'],
  ]) {
    live.paint(hub('off', status));
    assert.equal(codex().textContent, `Codex${tag}Always onAutoOff${words}${fix}`);
    assert.equal(codex().querySelector('.u-share-fix code').textContent, fix);
    assert.equal(codex().querySelector('.segments').getAttribute('aria-disabled'), 'true');
    assert.deepEqual(codex().querySelectorAll('.segments button').map((b) => b.hasAttribute('disabled')), [true, true, true]);
    assert.equal(selected(), 'off');
    assert.equal(codex().querySelectorAll('.u-bar').length, 0);
  }

  live.paint(hub('off'));
  assert.match(codex().textContent, /^CodexAlways onAutoOffClaude implements and reviews\./);
  assert.equal(codex().querySelector('.u-asof'), null);
  assert.equal(codex().querySelectorAll('.u-bar, .u-share-fix, [disabled], [aria-disabled]').length, 0);
  assert.equal(selected(), 'off');
  assert.deepEqual(codex().querySelectorAll('.segments button').map((b) => b.textContent), ['Always on', 'Auto', 'Off']);
  assert.equal(codex().querySelector('.segments').getAttribute('aria-label'), 'Codex share');
  assert.equal(codex().querySelector('.u-share-desc').textContent, 'Claude implements and reviews.');
  assert.deepEqual(root.querySelectorAll('.usage .u-head .title').map((el) => el.textContent), ['Claude', 'Codex']);

  for (const value of ['auto', 'always', 'off']) {
    await submit(value);
    const { url, opts } = posts.at(-1);
    assert.deepEqual([url, opts.method, opts.headers.accept, opts.body.toString()], ['/_hub/settings/codex', 'POST', 'application/json', `value=${value}`]);
    assert.equal(selected(), value);
    assert.equal(codex().querySelector('.u-share-desc').textContent, hub(value).codex.description);
    assert.equal(codex().querySelectorAll('.u-bar').length, value === 'off' ? 0 : 2);
    assert.match(codex().textContent, value === 'off' ? /^CodexAlways onAutoOffClaude implements and reviews\./ : /^Codexread [^]*?Always onAutoOff[^]*?(?:runs out|it's out)\.5-hour42% · resets/);
  }
  assert.equal(sidebarChanges, 3);
  refused = true;
  await submit('auto');
  assert.equal(selected(), 'off');
  assert.equal(TOASTS.at(-1), 'codex-share takes auto, always, or off');
});

// docs/adr/2026-11-03-1526-usage-picks-opus-auto-or-sonnet-for-claude-builders.md,
// docs/adr/2026-11-16-1030-builders-and-orchestrators-each-take-a-hub-default-a-board-can-override.md,
// docs/adr/2026-11-22-0130-the-auto-settings-are-hub-defaults-a-board-can-override.md
test("the hub page's Board defaults section, right under Usage, opens with Builders, Opus, Auto and Sonnet, whose helper says what Auto does, then Orchestrators, Opus and Sonnet, then each Auto setting On or Off, and saves each choice or shows a refusal", async () => {
  const document = { documentElement: { dataset: {} } };
  const { Element } = miniDom(class {}, document);
  const root = new Element('div');
  const listeners = [];
  const posts = [];
  let live;
  let refused = false;
  const now = t(19);
  const reading = { at: now.toISOString(), five_hour: { used_percentage: 42, resets_at: t(20).toISOString(), state: 'live' }, seven_day: null };
  const saved = { claudeModel: 'auto', orchestratorModel: 'opus', landTests: 1, tasksInProgress: 5, serves: 10, boardDefaults: { auto_build: false, auto_review: false, auto_merge: false, stage_splits: true, auto_close: false, auto_implement: false, pull_issues: 'off', linear_mirror: false } };
  const AUTO = { '/auto-build': 'auto_build', '/auto-review': 'auto_review', '/auto-merge': 'auto_merge', '/stage-splits': 'stage_splits', '/auto-close': 'auto_close', '/auto-implement': 'auto_implement', '/pull-issues': 'pull_issues', '/linear-mirror': 'linear_mirror' };
  const chosen = [];
  const hub = (claude = reading) => plain(hubView({ now, st: status(now, DEFAULTS), rows: [], codexShare: 'off', codex: USABLE, ...saved,
    sidebar: { pause: CALM_GATE, sites: [], hub: {}, notifications: {}, total: 0, usage: { claude, codex: null } } }));
  const context = vm.createContext({
    URLSearchParams, document, navigator: {},
    FormData: class { *[Symbol.iterator]() {} },
    BoardNewTask: { markup: () => '', wire() {} }, BoardAttach: ATTACH, BoardDrafts: DRAFTS, BoardView: { page: (root, site, run) => run({ ...HUB_PAGE(),root, $: (s) => root.querySelector(s), alive: () => true, atUnmount() {}, on: (target, type, fn) => listeners.push({ target, type, fn }) }) },
    HubSettings: { create: () => ({ B: {}, mount() {}, unmount() {} }) },
    BoardUI: { ...BOARD_UI },
    PromptAnswers: { wire: () => ({ shows: () => true }) },
    BoardDialogs: { choose: async (...args) => { chosen.push(args); return 'now'; } },
    fetch: async (url, opts) => {
      if (url.startsWith('/_hub/api/issue-backlog')) return { ok: true, json: async () => ({ backlog: { count: 3, more: false, boards: ['shop'] } }) };
      posts.push({ url, opts });
      const auto = Object.keys(AUTO).find((tail) => url.endsWith(tail));
      if (!refused && auto) saved.boardDefaults = { ...saved.boardDefaults, [AUTO[auto]]: auto === '/pull-issues' ? opts.body.get('value') : opts.body.get('value') === 'on' };
      else if (!refused && url.endsWith('-normal-priority')) saved[url.endsWith('/builders-normal-priority') ? 'buildersNormalPriority' : 'testsNormalPriority'] = opts.body.get('value') === 'normal';
      else if (!refused) Object.assign(saved, url.endsWith('/land-tests') ?{ landTests: Number(opts.body.get('value')) } : url.endsWith('/test-minutes') ? { testMinutes: Number(opts.body.get('value')) } : url.endsWith('/tasks-in-progress') ? { tasksInProgress: Number(opts.body.get('value')) } : url.endsWith('/serves') ? { serves: Number(opts.body.get('value')) } : { [url.endsWith('/claude-model') ? 'claudeModel' : 'orchestratorModel']: opts.body.get('value') });
      return { ok: !refused, json: async () => refused ? { error: 'claude-model takes opus, auto or sonnet' } : hub() };
    },
  });
  for (const file of ['ui-sidebar.js', 'ui-hub.js', 'hub-kit.js', 'view-hub.js']) vm.runInContext(fs.readFileSync(new URL(`../board/public/${file}`, import.meta.url), 'utf8'), context);
  heldLive(context, (opts) => { live = opts; });
  root.innerHTML = '<main><div class="hub-status"></div><section class="hub-settings"></section><div class="hub-foot"></div></main>';
  context.AppViews.hub.create(root, '/_hub', {});
  const claude = () => root.querySelectorAll('.usage .u-block')[0];
  const defaults = () => root.querySelector('section.board-defaults');
  const control = (name) => root.querySelector(`[data-model="${name}"]`);
  const selected = (name = 'builders') => control(name).querySelector('button[aria-pressed="true"]').value;
  const desc = (name) => control(name).parentNode.querySelector('.u-share-desc').textContent;
  const submit = (value, name = 'builders') => {
    const form = control(name);
    const button = form.querySelector(`button[value="${value}"]`);
    // Every submit listener, as the page runs them: HubKit.forms, and the Pull in issues ask, which takes that form while it is Off.
    const e = { target: form, submitter: { name: button.getAttribute('name'), value: button.value }, defaultPrevented: false, preventDefault() { e.defaultPrevented = true; } };
    return Promise.all(listeners.filter((l) => l.target === root && l.type === 'submit').map((l) => l.fn(e)));
  };
  const HELP = {
    opus: 'Always Opus. Auto would give small tasks to Sonnet.',
    auto: 'Auto: small tasks get Sonnet, the rest get Opus.',
    sonnet: 'Always Sonnet. Auto would give large tasks to Opus.',
  };
  const SWITCH = 'A running session takes a change when it next starts, the hub board’s at once while idle.';

  live.paint(hub());
  assert.equal(claude().querySelector('.u-head .title').textContent, 'Claude');
  assert.equal(claude().querySelectorAll('.model-label').length, 0, 'Usage keeps no model control');
  assert.equal(root.querySelector('section.usage').nextSibling, defaults());
  assert.equal(defaults().querySelector('h2').textContent, 'Board defaults');
  assert.deepEqual(defaults().querySelectorAll('.model-label').map((el) => el.textContent), ['Builders', 'Orchestrators', 'Pull in issues', 'Mirror Linear issues']);
  // docs/adr/2026-12-12-1107-the-autonomous-switches-are-one-permissions-seam.md: the Autonomous section, right under
  // Board defaults, holds the switches that let a board act without the owner's tap.
  const autonomous = root.querySelector('section.autonomous');
  assert.equal(defaults().nextSibling, autonomous);
  assert.equal(autonomous.querySelector('h2').textContent, 'Autonomous');
  assert.deepEqual(autonomous.querySelectorAll('.model-label').map((el) => el.textContent), ['Auto serve', 'Auto review', 'Auto-merge', 'Automatically stage split tickets', 'Close', 'Auto implement']);
  assert.match(autonomous.textContent, /Only you change these, here or in a board’s Board settings, which can override each\.$/);
  assert.deepEqual([control('builders').getAttribute('aria-label'), control('builders').getAttribute('action')], ['Builders', '/_hub/settings/claude-model']);
  assert.deepEqual([control('orchestrators').getAttribute('aria-label'), control('orchestrators').getAttribute('action')], ['Orchestrators', '/_hub/settings/orchestrator-model']);
  assert.deepEqual(control('builders').querySelectorAll('button').map((b) => b.textContent), ['Opus', 'Auto', 'Sonnet']);
  assert.deepEqual(control('orchestrators').querySelectorAll('button').map((b) => b.textContent), ['Opus', 'Sonnet']);
  assert.match(claude().textContent, /^Claude.*5-hour42%/);
  assert.match(defaults().textContent, /^Board defaultsBuildersOpusAutoSonnetAuto: small tasks get Sonnet, the rest get Opus\.OrchestratorsOpusSonnetEach board’s own session runs on Opus\..*Pull in issues/);
  assert.deepEqual([selected(), selected('orchestrators')], ['auto', 'opus']);
  for (const value of ['opus', 'sonnet', 'auto']) {
    await submit(value);
    const { url, opts } = posts.at(-1);
    assert.deepEqual([url, opts.method, opts.body.toString()], ['/_hub/settings/claude-model', 'POST', `value=${value}`]);
    assert.equal(selected(), value);
    assert.equal(desc('builders'), HELP[value]);
  }
  await submit('sonnet', 'orchestrators');
  assert.deepEqual([posts.at(-1).url, posts.at(-1).opts.body.toString()], ['/_hub/settings/orchestrator-model', 'value=sonnet']);
  assert.deepEqual([selected(), selected('orchestrators'), desc('orchestrators')], ['auto', 'sonnet', `Each board’s own session runs on Sonnet. ${SWITCH}`]);
  // An Auto setting saves On or Off for every board that doesn't override it.
  assert.deepEqual(control('auto_merge').querySelectorAll('button').map((b) => [b.textContent, b.getAttribute('aria-pressed')]), [['On', 'false'], ['Off', 'true']]);
  assert.equal(control('auto_merge').getAttribute('action'), '/_hub/settings/auto-merge');
  await submit('on', 'auto_merge');
  assert.deepEqual([posts.at(-1).url, posts.at(-1).opts.body.toString()], ['/_hub/settings/auto-merge', 'value=on']);
  assert.deepEqual([selected('auto_merge'), desc('auto_merge')], ['on', 'Claude merges a PR once it is approved, green and merges cleanly, and lands a build waiting to merge into the base branch.']);
  // docs/adr/2026-11-22-2221-an-approved-tasks-splits-land-in-todo-as-staging.md: on until the owner turns it off.
  assert.deepEqual([selected('stage_splits'), desc('stage_splits')], ['on', 'When the orchestrator splits a task you approved, each split lands in Todo as staged, skipping New.']);
  await submit('off', 'stage_splits');
  assert.deepEqual([posts.at(-1).url, posts.at(-1).opts.body.toString(), selected('stage_splits'), desc('stage_splits')],
    ['/_hub/settings/stage-splits', 'value=off', 'off', 'Each split of a task you approved comes in as an ask through New, which the orchestrator sorts.']);
  // docs/adr/2026-12-14-1010-auto-implement-stages-any-task-the-orchestrator-judges-ready.md: off until the owner turns it on.
  assert.deepEqual([selected('auto_implement'), desc('auto_implement')], ['off', 'A task is staged only on your Implement or your build words, and staged splits.']);
  await submit('on', 'auto_implement');
  assert.deepEqual([posts.at(-1).url, posts.at(-1).opts.body.toString(), selected('auto_implement')], ['/_hub/settings/auto-implement', 'value=on', 'on']);
  // docs/adr/2026-11-27-2345-a-board-pulls-in-open-github-issues-no-task-names.md: Off, Assigned only or All; turning it
  // on from Off asks with the count, and posts the answer as from; a change between on words asks nothing.
  assert.deepEqual(control('pull_issues').querySelectorAll('button').map((b) => [b.textContent, b.getAttribute('aria-pressed')]), [['Off', 'true'], ['Assigned only', 'false'], ['All', 'false']]);
  await submit('all', 'pull_issues');
  assert.deepEqual([posts.at(-1).url, posts.at(-1).opts.body.toString(), selected('pull_issues')], ['/_hub/settings/pull-issues', 'value=all&from=now', 'all']);
  assert.deepEqual(JSON.parse(JSON.stringify(chosen.map(([title, , choices]) => [title, choices.map((c) => c.label)]))), [['Pull in 3 open issues?', ['Pull all 3', 'Only new ones']]]);
  assert.match(chosen[0][1], /on \/shop are on no task/);
  assert.equal(posts.filter((p) => p.url === '/_hub/settings/pull-issues').length, 1, 'the form itself posts nothing');
  await submit('assigned', 'pull_issues');
  assert.deepEqual([posts.at(-1).opts.body.toString(), chosen.length, desc('pull_issues')], ['value=assigned', 1, 'The hub files each open issue assigned to you on a board’s GitHub repo that no task names, as a task to discuss.']);
  // docs/adr/2026-11-19-0602-one-hub-wide-build-cap-boards-take-turns.md: the hub's numbers step from the Capacity
  // section right below Board defaults.
  assert.equal(root.querySelector('section.autonomous').nextSibling, root.querySelector('section.capacity'));
  const step = async (action, value) => {
    const form = root.querySelector(`.capacity form[action="${action}"]`);
    await listeners.find((l) => l.target === root && l.type === 'submit').fn({ target: form, submitter: { name: 'value', value }, preventDefault() {} });
    return [posts.at(-1).url, posts.at(-1).opts.body.toString(), root.querySelector(`.capacity form[action="${action}"] output`).textContent];
  };
  assert.deepEqual(root.querySelectorAll('.capacity output').map((o) => o.textContent), ['5', '10', '1', '15 min']);
  assert.deepEqual(await step('/_hub/settings/tasks-in-progress', '4'), ['/_hub/settings/tasks-in-progress', 'value=4', '4']);
  assert.deepEqual(await step('/_hub/settings/serves', '9'), ['/_hub/settings/serves', 'value=9', '9']);
  assert.deepEqual(await step('/_hub/settings/land-tests', '2'), ['/_hub/settings/land-tests', 'value=2', '2']);
  assert.deepEqual(await step('/_hub/settings/test-minutes', '20'), ['/_hub/settings/test-minutes', 'value=20', '20 min']);
  // docs/adr/2026-12-04-2008-hub-settings-priority-and-the-pull-takes-the-oldest-first.md
  assert.equal(root.querySelector('section.capacity').nextSibling, root.querySelector('section.priority'), 'Priority sits right below Capacity');
  const priority = async (action, value) => {
    const form = () => root.querySelector(`.priority form[action="${action}"]`);
    await listeners.find((l) => l.target === root && l.type === 'submit').fn({ target: form(), submitter: { name: 'value', value }, preventDefault() {} });
    return [posts.at(-1).url, posts.at(-1).opts.body.toString(), form().querySelector('button[aria-pressed="true"]').value];
  };
  assert.deepEqual(await priority('/_hub/settings/builders-normal-priority', 'normal'), ['/_hub/settings/builders-normal-priority', 'value=normal', 'normal']);
  assert.deepEqual(await priority('/_hub/settings/tests-normal-priority', 'normal'), ['/_hub/settings/tests-normal-priority', 'value=normal', 'normal']);
  refused = true;
  await submit('opus');
  assert.equal(selected(), 'auto');
  assert.equal(TOASTS.at(-1), 'claude-model takes opus, auto or sonnet');

  // With no Claude reading yet, the Claude block still shows, and Board defaults keeps the controls.
  saved.claudeModel = 'sonnet';
  live.paint(hub(null));
  assert.deepEqual(root.querySelectorAll('.usage .u-head .title').map((el) => el.textContent), ['Claude', 'Codex']);
  assert.deepEqual([selected(), selected('orchestrators')], ['sonnet', 'sonnet']);
});

test("the hub page leads with a banner while pushes are held or snoozed, and its End snooze lifts a snooze", async () => {
  const document = { documentElement: { dataset: {} } };
  const { Element } = miniDom(class {}, document);
  const root = new Element('div');
  const listeners = [];
  const posts = [];
  let live;
  let loads = 0;
  let settingsTaken = 0;
  let sidebarChanges = 0;
  let settingsCtx;
  const now = t(10);
  const page = (n) => plain(hubView({ now, st: status(now, notify(DEFAULTS, n)), rows: [], sidebar: { pause: CALM_GATE, sites: [], hub: {}, notifications: {}, total: 0 } }));
  const context = vm.createContext({
    URLSearchParams, document, navigator: {},
    FormData: class { *[Symbol.iterator]() {} },
    BoardNewTask: { markup: () => '', wire() {} }, BoardAttach: ATTACH, BoardDrafts: DRAFTS, BoardView: { page: (root, site, run) => run({ ...HUB_PAGE(),root, $: (s) => root.querySelector(s), alive: () => true, atUnmount() {}, on: (target, type, fn) => listeners.push({ target, type, fn }) }) },
    HubSettings: { create: (el, site, ctx) => { settingsCtx = ctx; return { B: { takeSettings: () => settingsTaken++ }, mount() {}, unmount() {} }; } },
    BoardUI: { ...BOARD_UI },
    PromptAnswers: { wire: () => ({ shows: () => true }) },
    fetch: async (url, opts) => { posts.push({ url, opts }); return { ok: true, json: async () => ({}) }; },
  });
  for (const file of ['ui-sidebar.js', 'ui-hub.js', 'hub-kit.js', 'view-hub.js']) vm.runInContext(fs.readFileSync(new URL(`../board/public/${file}`, import.meta.url), 'utf8'), context);
  heldLive(context, (opts) => { live = opts; }, () => { loads++; });
  root.innerHTML = '<main><div class="hub-status"></div><section class="hub-settings"></section><div class="hub-foot"></div></main>';
  context.AppViews.hub.create(root, '/_hub', { sidebarChanged: () => sidebarChanges++ });
  const banner = () => root.querySelector('.hub-status .hold-banner');

  live.paint(page({}));
  assert.equal(banner(), null);

  const weekend = plain(hubView({ now: t(12, 0, 17), st: status(t(12, 0, 17), notify(DEFAULTS, { weekends_off: true })), rows: [], sidebar: { pause: CALM_GATE, sites: [], hub: {}, notifications: {}, total: 0 } }));
  live.paint(weekend);
  assert.equal(banner().textContent, 'Notifications held for the weekend until 12:00am Mon Oct 19');
  assert.equal(banner().querySelectorAll('button, form').length, 0);
  assert.equal(root.querySelector('.hub-status').firstChild, banner());

  live.paint(page({ snoozed_until: t(15).toISOString() }));
  assert.match(banner().textContent, /^Notifications snoozed until 3:00pm\s*End snooze$/);
  const form = banner().querySelector('form');
  const button = form.querySelector('button');
  await listeners.find((l) => l.target === root && l.type === 'submit').fn({ target: form, submitter: { name: button.getAttribute('name'), value: button.value }, preventDefault() {} });
  const { url, opts } = posts.at(-1);
  assert.deepEqual([url, opts.method, opts.headers.accept, opts.body.toString()], ['/_hub/settings/notifications', 'POST', 'application/json', 'snooze=off']);
  assert.deepEqual([loads, settingsTaken, sidebarChanges], [1, 1, 1]);

  settingsCtx.sidebarChanged();
  assert.deepEqual([loads, sidebarChanges], [2, 2]);
});

test('the pause stepper and banner forms save in place, refresh the sidebar and toast Keep going and Stop', async () => {
  const document = { documentElement: { dataset: {} } };
  const { Element } = miniDom(class {}, document);
  const root = new Element('div');
  const listeners = [];
  const posts = [];
  const toasts = [];
  let live;
  let changed = 0;
  const resets_at = new Date(Date.now() + 3600_000).toISOString();
  const five_hour = { used_percentage: 91, resets_at, state: 'live' };
  const choice = { pauseAt: 90, going: false };
  const gateNow = () => usageGate({ claude: { five_hour }, pauseAt: choice.pauseAt, keepGoing: choice.going ? { window: 'five_hour', until: resets_at } : undefined, machine: CALM_GATE.machine });
  const data = () => ({ integrations: [], capacity: { tasksInProgress: 5, serves: 10, landTests: 1, testMinutes: 15 }, priority: { builders: { name: 'builders_priority', label: 'Builders', value: 'background', choices: [], description: '' }, testSuites: { name: 'tests_normal_priority', label: 'Test Suites', value: 'background', choices: [], description: '' } },boardDefaults: plain(hubView({ now: new Date(), st: status(new Date(), DEFAULTS), rows: [], sidebar: { pause: CALM_GATE, sites: [], hub: {}, notifications: {}, total: 0 } })).boardDefaults, pause: gateNow(), usage: { claude: { at: new Date().toISOString(), five_hour } }, hub: {}, groups: [], awake: { on: false, unsupported: null }, update: { latest: null, auto: true, clone: false } });
  const context = vm.createContext({
    URLSearchParams, document, navigator: {}, FormData: class { *[Symbol.iterator]() {} },
    BoardNewTask: { markup: () => '', wire() {} }, BoardAttach: ATTACH, BoardDrafts: DRAFTS, BoardView: { page: (root, site, run) => run({ ...HUB_PAGE(),root, $: (s) => root.querySelector(s), toast: (text) => toasts.push(text), alive: () => true, atUnmount() {}, on: (target, type, fn) => listeners.push({ target, type, fn }) }) },
    HubSettings: { create: () => ({ B: {}, mount() {}, unmount() {} }) },
    BoardUI: { ...BOARD_UI }, PromptAnswers: { wire: () => ({ shows: () => true }) },
    fetch: async (url, opts) => {
      posts.push([url, opts.method, opts.body.toString()]);
      if (url.endsWith('/pause-at')) choice.pauseAt = Number(opts.body.get('value'));
      else choice.going = opts.body.get('value') === 'on';
      return { ok: true, json: async () => data() };
    },
  });
  for (const file of ['ui-sidebar.js', 'ui-hub.js', 'hub-kit.js', 'view-hub.js']) vm.runInContext(fs.readFileSync(new URL(`../board/public/${file}`, import.meta.url), 'utf8'), context);
  heldLive(context, (opts) => { live = opts; });
  root.innerHTML = '<main><div class="hub-status"></div><section class="hub-settings"></section><div class="hub-foot"></div></main>';
  context.AppViews.hub.create(root, '/_hub', { sidebarChanged: () => changed++ });
  live.paint(data());
  const submit = async (selector, value) => {
    const form = root.querySelector(selector);
    const button = form.querySelector(`button[value="${value}"]`);
    assert.ok(button);
    await listeners.find((l) => l.target === root && l.type === 'submit').fn({ target: form, submitter: { name: 'value', value }, preventDefault() {} });
  };
  await submit('.ub-step', '85');
  assert.match(root.querySelector('.ub-step output').textContent, /85%/);
  await submit('.ub-banner form', 'on');
  assert.ok(root.querySelector('.ub-going'));
  assert.match(toasts[0], /Keep going: work runs past the buffer until .*\./);
  await submit('.ub-banner form', 'off');
  assert.ok(root.querySelector('.ub-paused'));
  assert.equal(toasts[1], 'Stopped: new work waits again.');
  assert.equal(changed, 3);
  assert.deepEqual(posts, [['/_hub/settings/pause-at', 'POST', 'value=85'], ['/_hub/settings/keep-going', 'POST', 'value=on'], ['/_hub/settings/keep-going', 'POST', 'value=off']]);
});

// docs/adr/2026-11-10-1140-tapping-the-hub-pages-version-checks-npm-now.md
test("a tap on the footer's version checks npm now and shows the answer beside it: checking…, then up to date, pulling, a failure or a clone's commit", async () => {
  const document = { documentElement: { dataset: {} } };
  const { Element } = miniDom(class {}, document);
  const root = new Element('div');
  let live;
  const listeners = [], requests = [], answers = [];
  const context = vm.createContext({
    navigator: {},
    setTimeout: (fn) => Promise.resolve().then(fn),
    BoardNewTask: { markup: () => '', wire() {} }, BoardAttach: ATTACH, BoardDrafts: DRAFTS, BoardView: { page: (root, site, run) => run({ ...HUB_PAGE(),$: (s) => root.querySelector(s), alive: () => true, atUnmount() {}, on: (target, type, fn) => listeners.push({ target, type, fn }) }) },
    BoardDialogs: { confirm: async () => true },
    AppShell: { reload() {} },
    fetch: (url, init = {}) => { requests.push([url, init.method || 'GET', init.body]); return new Promise((resolve) => answers.push(resolve)); },
    HubSettings: { create: () => ({ B: {}, mount() {}, unmount() {} }) },
    BoardUI: { ...BOARD_UI },
    PromptAnswers: { wire: () => ({ shows: () => true }) },
    HubKit: kit((opts) => { live = opts; }),
  });
  for (const file of ['ui-sidebar.js', 'ui-hub.js', 'view-hub.js']) vm.runInContext(fs.readFileSync(new URL(`../board/public/${file}`, import.meta.url), 'utf8'), context);
  root.innerHTML = '<main><div class="hub-status"></div><section class="hub-settings"></section><div class="hub-foot"></div></main>';
  document.body = root;
  context.AppViews.hub.create(root, '/_hub', {});
  const now = t(19);
  live.paint({ ...hubView({ now, st: status(now, DEFAULTS), rows: [], code: { running: 'abc', onDisk: 'abc' },
    sidebar: { pause: CALM_GATE, sites: [], hub: { tone: 'ok', word: 'ok', detail: '' }, notifications: {}, total: 0 } }), version: '0.7.7' });
  const tap = () => listeners.find((l) => l.target === root.querySelector('.hub-foot') && l.type === 'click').fn({ target: root.querySelector('[data-check-update]') });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const note = () => root.querySelector('.update-note')?.textContent ?? null;
  const reply = (status, body) => answers.shift()({ ok: status < 400, json: async () => body });

  assert.equal(root.querySelector('[data-check-update]').textContent, '0.7.7');
  assert.equal(root.querySelector('.hub-foot a').getAttribute('href'), 'https://kickflip.sh');
  assert.equal(root.querySelector('.hub-foot a[data-check-update]'), null, 'the link is not the update button');
  assert.equal(root.querySelector('[data-auto-update]').hasAttribute('checked'), true);
  assert.equal(note(), null);
  const paintWith = (update) => live.paint({ ...hubView({ now, st: status(now, DEFAULTS), rows: [], code: { running: 'abc', onDisk: 'abc' },
    sidebar: { pause: CALM_GATE, sites: [], hub: { tone: 'ok', word: 'ok', detail: '' }, notifications: {}, total: 0 }, update }), version: '0.7.7' });
  paintWith({ latest: '0.7.8', auto: false, clone: false });
  assert.equal(root.querySelector('[data-check-update]').textContent, '0.7.7 > 0.7.8 (new)');
  assert.equal(root.querySelector('[data-auto-update]').hasAttribute('checked'), false);
  assert.equal(root.querySelector('[data-auto-restart]'), null);
  paintWith({ latest: null, auto: true, clone: true });
  assert.equal(root.querySelector('[data-auto-update]'), null);
  // docs/adr/2026-11-30-1300-a-forks-hub-files-a-merge-upstream-task-for-each-new-release.md: a fork's newer release is
  // its Merge upstream task, which a tap on the version opens.
  paintWith({ latest: '0.7.8', auto: false, clone: false, merge: { version: '0.7.8', key: 'kickflip/T-3', href: '/kickflip-hub/#selectedCard=kickflip%2FT-3' } });
  assert.equal(root.querySelector('a.version').textContent, '0.7.7 > 0.7.8 (merge)');
  assert.equal(root.querySelector('a.version').getAttribute('href'), '/kickflip-hub/#selectedCard=kickflip%2FT-3');
  assert.equal(root.querySelector('[data-check-update]'), null, 'the tap opens the task, not a check');
  assert.equal(root.querySelector('[data-auto-update]').hasAttribute('checked'), false, 'a fork keeps the auto update box');
  paintWith({ latest: null, auto: true, clone: false });
  tap();
  await settle();
  assert.deepEqual(requests, [['/_hub/check-update', 'POST', '{}']]);
  assert.equal(note(), 'checking…');
  tap();
  await settle();
  assert.equal(requests.length, 1, 'a tap while a check runs asks nothing more');
  reply(200, { state: 'same', latest: '0.7.7' });
  await settle();
  assert.equal(note(), 'up to date');
  for (const [out, text] of [
    [{ state: 'failed', error: 'npm answered 503' }, 'check failed: npm answered 503'],
    [{ state: 'clone', commit: 'abc1234' }, 'abc1234 · pulls with main'],
  ]) {
    tap();
    await settle();
    reply(200, out);
    await settle();
    assert.equal(note(), text);
  }
  tap();
  await settle();
  reply(500, {});
  await settle();
  assert.equal(note(), 'could not check. Is the host awake?');
});

// docs/adr/2026-11-16-2345-the-hub-reports-its-pull-and-the-page-reads-it.md
test("the pull's state is the hub's: a page opened mid-pull, or after a failed one, reads what the tapping page does, and the restart shows the new version with no reload row", async () => {
  const now = t(19);
  const data = (version, pull) => ({ ...hubView({ now, st: status(now, DEFAULTS), rows: [], code: { running: 'abc', onDisk: 'abc' },
    sidebar: { pause: CALM_GATE, sites: [], hub: { tone: 'ok', word: 'ok', detail: '' }, notifications: {}, total: 0 }, update: { latest: null, auto: true, clone: false, pull } }), version });
  const hub = { up: true, data: null };
  const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((resolve) => setImmediate(resolve)); };
  // A page opened on the hub as it answers now, painted with that answer.
  function open() {
    const document = { documentElement: { dataset: {} } };
    const { Element } = miniDom(class {}, document);
    const root = new Element('div');
    const page = { reloads: 0, listeners: [], live: null };
    const context = vm.createContext({
      navigator: {},
      setTimeout: (fn) => setImmediate(fn),
      BoardNewTask: { markup: () => '', wire() {} }, BoardAttach: ATTACH, BoardDrafts: DRAFTS, BoardView: { page: (r, site, run) => run({ ...HUB_PAGE(),$: (s) => root.querySelector(s), alive: () => true, atUnmount() {}, on: (target, type, fn) => page.listeners.push({ target, type, fn }) }) },
      BoardDialogs: { confirm: async () => true },
      AppShell: { reload() { page.reloads++; } },
      fetch: async (url) => {
        if (url === '/_hub/check-update') return { ok: true, json: async () => ({ state: 'pulling', latest: '0.7.8' }) };
        if (!hub.up) throw new Error('hub is restarting');
        return { ok: true, json: async () => hub.data };
      },
      HubSettings: { create: () => ({ B: {}, mount() {}, unmount() {} }) },
      BoardUI: { ...BOARD_UI },
      PromptAnswers: { wire: () => ({ shows: () => true }) },
      HubKit: kit((opts) => { page.live = opts; }),
    });
    for (const file of ['ui-sidebar.js', 'ui-hub.js', 'view-hub.js']) vm.runInContext(fs.readFileSync(new URL(`../board/public/${file}`, import.meta.url), 'utf8'), context);
    root.innerHTML = '<main><div class="hub-status"></div><section class="hub-settings"></section><div class="hub-foot"></div></main>';
    document.body = root;
    context.AppViews.hub.create(root, '/_hub', {});
    page.live.paint(hub.data);
    page.tap = () => page.listeners.find((l) => l.target === root.querySelector('.hub-foot') && l.type === 'click').fn({ target: root.querySelector('[data-check-update]') });
    page.version = () => root.querySelector('.version').textContent;
    page.note = () => { const n = root.querySelector('.update-note'); return n && [n.getAttribute('class'), n.textContent]; };
    return page;
  }

  hub.data = data('0.7.7', { state: 'idle' });
  const tapper = open();
  assert.equal(tapper.note(), null);
  hub.data = data('0.7.7', { state: 'pulling', latest: '0.7.8' });
  tapper.tap();
  await settle();
  assert.deepEqual(tapper.note(), ['update-note pulling', 'pulling 0.7.8…']);

  // Another page, opened while the hub pulls.
  hub.data = data('0.7.7', { state: 'pulling', latest: '0.7.8' });
  const fresh = open();
  assert.deepEqual(fresh.note(), ['update-note pulling', 'pulling 0.7.8…']);
  fresh.tap();
  await settle();
  assert.deepEqual(fresh.note(), ['update-note pulling', 'pulling 0.7.8…'], 'a tap while a pull runs asks nothing more');

  // The hub restarts on the new version: both show it, with no reload text.
  hub.up = false;
  await settle();
  assert.deepEqual(fresh.note(), ['update-note pulling', 'pulling 0.7.8…'], 'the hub being down mid-restart is still the pull');
  hub.up = true;
  // The pull is over but the restart hasn't come (it waits while the hub is busy): the tapping page no longer reads pulling.
  hub.data = data('0.7.7', { state: 'idle' });
  await settle();
  for (const page of [tapper, fresh]) assert.equal(page.note(), null, 'an installed pull awaiting its restart is not pulling');
  hub.data = data('0.7.8', { state: 'idle' });
  await settle();
  for (const page of [tapper, fresh]) {
    assert.equal(page.note(), null, 'a pull that ends asks for no reload: the sidebar banner does');
    assert.match(page.version(), /^0\.7\.8/, 'the row shows the new version');
    assert.equal(page.reloads, 0);
  }
  // The pull is no longer followed: the hub going back to 0.7.7 is not read by the pages that saw 0.7.8.
  hub.data = data('0.7.7', { state: 'idle' });
  await settle();
  for (const page of [tapper, fresh]) assert.match(page.version(), /^0\.7\.8/, 'a pull that ended is no longer followed');
  hub.data = data('0.7.8', { state: 'idle' });
  assert.equal(open().note(), null, 'a page opened after the restart is already on the new version');
  // A saved copy drawn under an older version, then the hub's answer on a newer one: no reload text.
  hub.data = data('0.7.7', { state: 'idle' });
  const saved = open();
  saved.live.paint(data('0.7.8', { state: 'idle' }));
  assert.equal(saved.note(), null, 'a copy saved under an older version draws no reload text');
  assert.match(saved.version(), /^0\.7\.8/);

  // A failed pull reads red with its reason on a page opened after it, and a tap pulls again.
  hub.data = data('0.7.7', { state: 'failed', latest: '0.7.8', error: 'npm exited 1' });
  const after = open();
  assert.deepEqual(after.note(), ['update-note failed', 'update failed: npm exited 1']);
  hub.data = data('0.7.7', { state: 'pulling', latest: '0.7.8' });
  after.tap();
  await settle();
  assert.deepEqual(after.note(), ['update-note pulling', 'pulling 0.7.8…']);
});

// docs/adr/2026-11-12-2345-a-haiku-router-files-each-incoming-request-on-a-board.md
test("the hub page's New strip sits under Boards, drawn by the board's own New strip under a New head, with an empty state", () => {
  const document = { documentElement: { dataset: {} } };
  const { Element } = miniDom(class {}, document);
  const root = new Element('div');
  let live;
  const strips = [];
  const context = vm.createContext({
    navigator: {}, localStorage: { getItem: () => null },
    BoardNewTask: { markup: () => '', wire() {} }, BoardAttach: ATTACH, BoardDrafts: DRAFTS, BoardView: { page: (r, site, run) => run({ ...HUB_PAGE(), $: (s) => r.querySelector(s), alive: () => true, atUnmount() {}, on() {} }) },
    HubSettings: { create: () => ({ B: {}, mount() {}, unmount() {} }) },
    BoardUI: { ...BOARD_UI, newStrip: (entries, opts) => { strips.push({ entries, opts }); return `<i class="strip">${entries.length}</i>`; } },
    PromptAnswers: { wire: () => ({ shows: () => true }) },
    HubKit: kit((opts) => { live = opts; }),
  });
  for (const file of ['ui-sidebar.js', 'ui-hub.js', 'view-hub.js']) vm.runInContext(fs.readFileSync(new URL(`../board/public/${file}`, import.meta.url), 'utf8'), context);
  root.innerHTML = '<main><div class="hub-status"></div><section class="hub-settings"></section><div class="hub-foot"></div></main>';
  document.body = root;
  context.AppViews.hub.create(root, '/_hub', {});
  const now = t(19);
  const row = { id: 'r1', at: now.toISOString(), text: 'checkout', via: 'slack', by: 'Maya', reason: 'shop', to: { route: 'alpha', ref: 'T-1', title: 'Checkout', href: '/alpha/#selectedCard=w%2FT-1' } };
  const view = (routed) => hubView({ now, st: status(now, DEFAULTS), routed,
    sidebar: { pause: CALM_GATE, sites: [{ route: 'alpha', board: true }], hub: { tone: 'ok', word: 'healthy', detail: '1 of 1 site up' }, notifications: {}, total: 0 },
    rows: [{ route: 'alpha', title: 'Alpha', state: 'up' }, { route: 'page', title: 'Page', state: 'up' }], code: { running: 'abc', onDisk: 'abc' } });
  assert.deepEqual(plain(view([row]).routed), [row]);
  live.paint({ ...view([row]), version: '1' });
  const section = root.querySelector('section.new-strip.routed');
  assert.equal(section.getAttribute('aria-label'), 'New');
  const order = section.parentNode.children.filter((el) => el.tagName === 'H2' || el === section).map((el) => (el === section ? 'New' : el.textContent));
  assert.deepEqual(order.slice(-3), ['Boards', 'New', 'Pages'], 'it follows the Boards group');
  assert.deepEqual(plain(strips.at(-1).entries), [{ id: 'r1', routed: row }]);
  assert.equal(strips.at(-1).opts.label, 'New');
  live.paint({ ...view([]), version: '1' });
  assert.deepEqual(strips.at(-1).entries.length, 0);
  assert.match(strips.at(-1).opts.empty, /^Nothing new yet\./);
});

// docs/adr/2026-11-16-0600-the-hubs-new-task-box-files-through-the-router.md
// docs/adr/2026-11-16-1600-owner-taps-wait-for-the-host-in-the-outbox.md
test("the hub page's New task box sends through the page's outbox: its row leads the New strip at once, the task posts to the router under its send id with its files, waits for the host while the hub is out of reach and goes on its own once it is back, and a refusal reads not sent", async () => {
  const document = { documentElement: { dataset: {} } };
  const { Element } = miniDom(class {}, document);
  const root = new Element('div');
  let wired = null, live = null, loads = 0;
  const posts = [], toasts = [], moves = [], cleared = [], strips = [];
  let hub = 'up';
  const settle = () => new Promise((r) => setImmediate(r));
  const context = vm.createContext({
    navigator: {}, localStorage: { getItem: () => null },
    BoardNewTask: { markup: () => '', wire: (B) => { wired = B; } }, BoardDrafts: DRAFTS,
    BoardView: { page: (root, site, run) => run({ ...HUB_PAGE(), root, $: (s) => root.querySelector(s), atUnmount() {}, on() {}, alive: () => true, toast: (text) => toasts.push(text) }) },
    BoardAttach: { ...ATTACH, move: (from, to, site) => moves.push([from, to, site]), saved: () => [{ name: 'a.png', state: 'up' }], settled: async () => true,
      files: () => [{ name: 'a.png', url: 'uploads/1-a.png' }], clear: (id, site) => cleared.push([id, site]) },
    fetch: async (url, init) => {
      if (hub === 'down') throw new TypeError('Failed to fetch');
      posts.push([url, JSON.parse(init.body)]);
      return { ok: hub === 'up', status: hub === 'up' ? 202 : 400, json: async () => ({ error: 'no' }) };
    },
    HubSettings: { create: () => ({ B: {}, mount() {}, unmount() {} }) },
    BoardUI: { ...BOARD_UI, sendWithin: (send) => send(new AbortController().signal), newStrip: (entries) => { strips.push(entries); return ''; } },
    PromptAnswers: { wire: () => ({ shows: () => true }) },
    HubKit: kit((opts) => { live = opts; }, () => { loads += 1; }),
  });
  for (const file of ['ui-sidebar.js', 'ui-hub.js', 'view-hub.js']) vm.runInContext(fs.readFileSync(new URL(`../board/public/${file}`, import.meta.url), 'utf8'), context);
  root.innerHTML = '<main><div class="hub-status"></div><section class="hub-settings"></section><div class="hub-foot"></div></main>';
  context.AppViews.hub.create(root, '/_hub', {});
  const now = t(19);
  live.paint({ ...hubView({ now, st: status(now, DEFAULTS), routed: [],
    sidebar: { pause: CALM_GATE, sites: [{ route: 'alpha', board: true }], hub: { tone: 'ok', word: 'healthy', detail: '1 of 1 site up' }, notifications: {}, total: 0 },
    rows: [{ route: 'alpha', title: 'Alpha', state: 'up' }], code: { running: 'abc', onDisk: 'abc' } }), version: '1' });
  const rows = () => plain(strips.at(-1).filter((e) => e.unsent).map((e) => [e.text, e.unsent.state]));

  const early = wired.enqueue(undefined, { kind: 'ask', text: 'first' });
  await settle();
  assert.deepEqual([early, rows(), posts.length], [undefined, [['first', 'held']], 0], 'off a saved copy a send waits for the live answer');
  live.linked(true);
  await settle();
  assert.deepEqual([posts.map(([, b]) => b.text), rows()], [['first'], []], 'the live answer sends it');
  posts.length = 0;
  loads = 0;

  assert.equal(wired.enqueue(undefined, { kind: 'ask', text: 'fix it', attached: 'ask', fields: { quick: true } }), undefined, 'the send never waits');
  assert.deepEqual(rows(), [['fix it', 'sending']]);
  const sendBox = moves[0][1];
  assert.deepEqual(moves, [['ask', sendBox, '/_hub']], "the box's files move with the task");
  await settle();
  assert.deepEqual(posts, [['/_hub/route', { text: 'fix it', files: [{ name: 'a.png', url: 'uploads/1-a.png' }], quick: true, sendId: sendBox.slice('send:'.length) }]]);
  assert.deepEqual([cleared, loads, rows()], [[[sendBox, '/_hub']], 1, []], 'the row leaves once the hub lists the task');

  hub = 'down';
  wired.enqueue(undefined, { kind: 'ask', text: 'plan it', fields: { request: 'grill' } });
  await settle();
  wired.enqueue(undefined, { kind: 'ask', text: 'later' });
  await settle();
  assert.deepEqual([rows(), posts.length, toasts], [[['plan it', 'held'], ['later', 'held']], 1, []], 'out of reach, each waits for the host, untoasted');
  hub = 'up';
  live.linked(true);
  await settle();
  assert.deepEqual([posts.slice(1).map(([, b]) => b.text), rows()], [['plan it', 'later'], []], 'back in reach, they go on their own, in order');
  assert.deepEqual(posts[1][1], { text: 'plan it', files: [], request: 'grill', sendId: posts[1][1].sendId });

  hub = 'refused';
  wired.enqueue(undefined, { kind: 'ask', text: 'y' });
  await settle();
  assert.deepEqual([rows(), toasts], [[['y', 'failed']], ['no']], 'an answered error reads not sent and toasts why');

  hub = 'up';
  posts.length = 0;
  wired.enqueue(undefined, { kind: 'ask', text: 'z' });
  await settle();
  assert.deepEqual([posts.map(([, b]) => /** @type {any} */ (b).text), rows()], [['z'], [['y', 'failed']]], 'a send behind a failed one goes out, the failed one keeping its Retry and X');
});

// docs/adr/2026-12-04-1300-slack-emoji-are-typed-into-plain-text-fields.md
test("Hub › Slack's emoji rows: each PR state's reaction and the signature, with its default's name and the name picked over it", () => {
  const rows = (view) => view.rows.map((r) => [r.kind, r.title, r.standard, r.name]);
  const has = prEmojiView({ picks: {}, signOff: 'skateboard', line: '_- written by Claude Opus :skateboard:_' });
  assert.equal(has.label, 'Reactions and signature');
  assert.equal(has.note, "One set for every board. A PR's Slack messages get its state's reaction, each Slack message on a Slack-filed task gets its status's, and every message with Claude’s words ends with the signature, “_- written by Claude Opus :skateboard:_”. Claude's Slack connector can't remove a reaction, so each new one joins the ones before it.");
  assert.deepEqual(rows(has), [
    ['approved', 'Approved', 'white_check_mark', ''],
    ['merged', 'Merged', 'large_purple_circle', ''],
    ['closed', 'Closed', 'x', ''],
    ['received', 'Received', 'eyes', ''],
    ['thinking', 'Thinking', 'thinking_face', ''],
    ['waiting', 'Waiting on owner', 'raised_hand', ''],
    ['done', 'Done', 'white_check_mark', ''],
    ['signature', 'Signature', 'skateboard', ''],
  ]);
  assert.ok(STANDARD_EMOJI.some((e) => e.name === 'white_check_mark' && e.char === '✅'));
  assert.ok(has.rows.every((r) => STANDARD_EMOJI.some((e) => e.name === r.standard)), 'every default previews');
  // A custom name keeps its name; a pick that is the default's own name is the default.
  assert.deepEqual(rows(prEmojiView({ picks: { approved: 'tada', closed: 'x' }, signOff: 'ship_it', line: '_- written by Claude Opus :ship_it:_' })).filter((r) => r[3]), [
    ['approved', 'Approved', 'white_check_mark', 'tada'],
    ['signature', 'Signature', 'skateboard', 'ship_it'],
  ]);
});
