// The hub's own views' data (docs/adr/2026-10-29-2005-one-app-for-the-whole-hub.md): what GET /_hub/api/hub and
// /_hub/api/settings answer, with every word the hub page and its settings modals show. hub.mjs reads the state
// these take; integration readiness rows and their words come from readiness.mjs; board/public/view-hub.js and view-hub-settings.js only lay the words out.
// st is a push.mjs queueStatus(now) result throughout.
import { clock, holdLine } from './schedule.mjs';
import { CHOICES as DURATIONS, FOREVER, durationEnd, endOf } from './duration.mjs';
import { siteIcon } from './icons.mjs';
import { codexStatus } from '../shared/codex.mjs';
import { AUTONOMOUS_KEYS, BOARD_DEFAULT_BUILT_INS, MAX_LAND_TESTS, MAX_SERVES, MAX_TASKS_IN_PROGRESS, TEST_MINUTES } from '../shared/hub-settings.mjs';
import { autoViews, buildersPriorityView, buildersView, orchestratorsView, testSuitesPriorityView } from '../shared/model-views.mjs';
import { PR_EMOJI, SIGN_OFF_DEFAULT, slackFailureRate, slackNextTry } from './slack.mjs';
import { SLACK_UNREACHABLE } from './slack-connector.mjs';

let stamp = 0;
// The stamp of an answer of /_hub/api/hub or /_hub/api/settings, taken before it reads any state: each is higher than
// the last, and the clock keeps it rising across a restart. A page shows only an answer stamped higher than its own
// ([The hub page shows the newest answer by the hub's stamp](../docs/adr/2026-12-18-1810-the-hub-page-shows-the-newest-answer-by-the-hubs-stamp.md)).
export const nextStamp = (now = Date.now()) => (stamp = Math.max(stamp + 1, now));

export const capital = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const timeOfDay = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); const d = new Date(); d.setHours(h, m, 0, 0); return clock(d, d); };

// When pushes go now, for the device row.
const deviceLine = (st, now) => (st.hold ? holdLine(st.hold, now) : 'pushes go out after each check');
// The muted hint under Overnight work's time, in the owner's words.
const CHECK_HINT = "checks every minute while you're here, every 5 when away";

// One site's row on the hub page: a word for the site, then each of its board links that isn't passing. links is the
// board's boards.mjs linksOf, or undefined for a site that isn't a board. A broken link reads amber degraded, since the
// site still answers; red is for a site that is down (docs/adr/2026-11-03-0501-the-hub-reads-healthy-degraded-or-a-site-down.md).
// since is when the word began: the process state's start, or the first of the faults standing on its links.
export function siteHealth(r, links) {
  const down = { port: 'down · not answering', files: 'down · folder missing' }[r.serves] || 'down · restarting';
  if (r.state !== 'up') return { tone: r.state === 'down' ? 'down' : 'wait', word: r.state === 'down' ? down : r.state, since: r.since ?? null, lines: [] };
  if (!links) return { tone: 'ok', word: 'up', lines: [] };
  const off = links.filter((l) => !l.ok);
  const broken = off.filter((l) => l.state === 'broken');
  const events = links.find((l) => l.link === 'events');
  const heard = ['asleep', 'starting'].includes(events?.listen) ? events.listen : events?.ok ? 'listening' : 'not listening';
  const word = broken.length ? `degraded · ${heard}` : off.length ? `up · ${heard} · ${off.length} settling` : `up · ${heard} · every link passes`;
  return { tone: off.length ? 'wait' : 'ok', word, ...(off.length ? { since: (broken.length ? broken : off).map((l) => l.since).sort()[0] ?? null } : {}), lines: off.map((l) => ({ link: l.link, detail: `${l.state === 'broken' ? '' : 'settling: '}${l.detail}` })) };
}

// builder: the Claude model's word for who builds when Codex doesn't (BUILDER_WORDS).
const CODEX_CHOICES = [
  { value: 'always', label: 'Always on', description: () => 'Codex implements and reviews. Work pauses when it runs out.' },
  { value: 'auto', label: 'Auto', description: (builder) => `Codex implements and reviews, and ${builder} takes over while it's out.` },
  { value: 'off', label: 'Off', description: (builder) => `${builder} implements and reviews.` },
];

// The Usage card's Codex block (docs/adr/2026-11-01-1521-codex-share-follows-whether-codex-is-usable.md). share is the setting in
// effect and status a shared/codex.mjs codexStatus; while Codex isn't usable, tag, description and fix say why and
// what to run, and the choices are disabled. claudeModel names who takes over (docs/adr/2026-11-03-1526-usage-picks-opus-auto-or-sonnet-for-claude-builders.md).
const codexView = (share, status, claudeModel) => ({
  usable: status.usable,
  tag: status.usable ? null : status.reason,
  share,
  choices: CODEX_CHOICES.map(({ value, label }) => ({ value, label, on: value === share })),
  description: status.usable ? CODEX_CHOICES.find((c) => c.value === share).description(BUILDER_WORDS[claudeModel]) : status.words,
  fix: status.fix,
});

// The Usage card's Claude block: model is push.mjs readClaudeModel, Builders. builder is the word for who builds when
// Claude does, which the Codex share and pause line descriptions use: the forced model, or Claude under Auto.
const BUILDER_WORDS = { opus: 'Opus', sonnet: 'Sonnet', auto: 'Claude' };
const claudeView = (model) => ({ model, builder: BUILDER_WORDS[model] });
// docs/adr/2026-11-22-0130-the-auto-settings-are-hub-defaults-a-board-can-override.md
// The Board defaults section, right under Usage (shared/model-views.mjs): Builders, Orchestrators (orchestrator is
// push.mjs readOrchestratorModel), then the Auto settings, defaults being hub-settings.mjs readBoardDefaults; autonomous,
// the Autonomous section's, right under it
// ([The Autonomous switches are one permissions seam](../docs/adr/2026-12-12-1107-the-autonomous-switches-are-one-permissions-seam.md)).
const boardDefaultsView = (model, orchestrator, defaults) => {
  const views = autoViews(defaults);
  return {
    builders: buildersView(model),
    orchestrators: orchestratorsView(orchestrator),
    auto: views.filter((v) => !AUTONOMOUS_KEYS.includes(v.name)),
    autonomous: views.filter((v) => AUTONOMOUS_KEYS.includes(v.name)),
  };
};

// sidebar: the /_hub/sidebar.json data, and hub.restart is true while the hub runs older code than its files, for the Hub row's Restart hub; rows: hub.mjs status() rows; links: Map of route to linksOf; code: {running, onDisk}, the hub's code hashes
// (boards.mjs); host: the address the page was loaded from; version: the running hub's package.json version, named in the footer; update: {latest: the newer version npm has or null, auto: the auto update box, clone: whether the hub is a clone, which never pulls, merge: a fork's Merge upstream task for latest, {version, key, href}, or null}; rules: the hub rules; codexShare: push.mjs readCodexShare(codex); claudeModel: push.mjs readClaudeModel; orchestratorModel: push.mjs readOrchestratorModel; boardDefaults: hub-settings.mjs readBoardDefaults; landTests: push.mjs readLandTests; tasksInProgress: hub-settings.mjs readTasksInProgress; serves: hub-settings.mjs readServes; testMinutes: hub-settings.mjs readTestMinutes, these drawn in capacity; buildersNormalPriority, testsNormalPriority: hub-settings.mjs readBuildersNormalPriority and readTestsNormalPriority, drawn in priority;
// codex: a shared/codex.mjs codexStatus; awake: {on: awake.mjs awakeOn, unsupported: awake.mjs awakeUnsupported}, which Health's Keep awake row shows.
// Boards and Pages stay apart, as in the sidebar (board/public/ui-sidebar.js). routed: router.mjs routedRows, the New
// strip under Boards (docs/adr/2026-11-12-2345-a-haiku-router-files-each-incoming-request-on-a-board.md). restarts: auto-restarts.mjs
// restartLines, the line a board's row adds for its last automatic restart.
// hold, for the page's banner, is null unless pushes are held or snoozed; its text matches the sidebar moon's tooltip,
// and end is true when End can lift it, which only a snooze allows.
export function hubView({ now, st, sidebar, rows, links = new Map(), code = {}, host = '', version, update = { latest: null, auto: true, clone: false }, rules = [], remembered = new Map(), integrations = [], codexShare = 'off', claudeModel = 'auto', orchestratorModel = 'opus', boardDefaults = BOARD_DEFAULT_BUILT_INS, landTests = MAX_LAND_TESTS, tasksInProgress = MAX_TASKS_IN_PROGRESS, serves = MAX_SERVES, testMinutes = TEST_MINUTES, buildersNormalPriority = false, testsNormalPriority = false, codex = codexStatus({ installed: false }), awake = { on: false, unsupported: null }, routed = [], restarts = new Map() }) {
  const boards = new Set(sidebar.sites.filter((x) => x.board).map((x) => x.route));
  const current = Boolean(code.running && code.running === code.onDisk);
  const codeLine = current ? ` · runs the code in its files (${code.onDisk})` : '';
  const site = (r) => {
    const health = siteHealth(r, links.get(r.route));
    const restarted = restarts.get(r.route);
    return { route: r.route, title: r.title, icon: siteIcon(r.route, r), href: `/${encodeURIComponent(r.route)}/`, ...health, lines: restarted ? [...health.lines, restarted] : health.lines,
      remembered: remembered.get(r.route) || [] };
  };
  const groups = [['Boards', rows.filter((r) => boards.has(r.route))], ['Pages', rows.filter((r) => !boards.has(r.route))]]
    .filter(([, list]) => list.length).map(([label, list]) => ({ label, sites: list.map(site) }));
  return {
    hub: { tone: sidebar.hub.tone, word: sidebar.hub.word, detail: `${sidebar.hub.detail}${codeLine}`, restart: !current },
    awake,
    groups,
    routed,
    integrations,
    usage: sidebar.usage,
    pause: sidebar.pause,
    codex: codexView(codexShare, codex, claudeModel),
    claude: claudeView(claudeModel),
    boardDefaults: boardDefaultsView(claudeModel, orchestratorModel, boardDefaults),
    capacity: { tasksInProgress, serves, landTests, testMinutes },
    priority: { builders: buildersPriorityView(buildersNormalPriority), testSuites: testSuitesPriorityView(testsNormalPriority) },
    empty: rows.length === 0,
    notifications: { on: st.settings.notifications.on, text: sidebar.notifications.text, device: deviceLine(st, now) },
    hold: st.hold && st.hold.why !== 'off' ? { text: `Notifications ${holdLine(st.hold, now)}`, end: st.hold.why === 'snoozed' } : null,
    rules: rules.length ? plural(rules.length, 'rule') : 'None yet',
    host,
    version,
    update,
    total: sidebar.total,
  };
}

export const SNOOZE_REFUSED = 'That snooze ends in the past or more than 30 days on. Pick another time.';
const SNOOZE_FOREVER = 'until you end it';
const PAUSE_FOREVER = 'until you resume';

const untilWords = (end, now, forever) => (end === FOREVER ? forever : `until ${clock(end, now)}`);
// The shared duration picker's chips (duration.mjs), each with when it would end if chosen at `now`.
const durationChoices = (now, forever) => DURATIONS.map(([value, label]) => ({ value, label, until: untilWords(durationEnd(now, value), now, forever) }));
const snoozedUntil = (n, now) => (n.on ? endOf(n.snoozed_until, now) : null);

// The hub page's hub settings: the on/off, snooze and weekend controls (docs/adr/2026-10-29-1639-notifications-can-be-off-snoozed-or-off-on-weekends.md),
// the nightly time with Overnight work, hub rules and the Linear key, of which only whether it is set, whether Linear refused it and
// its workspace are shown (tickets/linear.mjs linearStatus; docs/adr/2026-11-01-1436-kickflip-reaches-linear-with-a-key-on-the-mac.md),
// Snooze's choices are null while notifications are off. Keep awake's toggle (docs/adr/2026-11-09-1200-keep-awake-is-a-toggle-that-holds-the-mac-awake-only-on-ac-power.md) is hubView's awake.
// overnight is overnight.mjs overnightJobs, the Overnight work modal's job rows.
// pausedUntil is Pause hub's end, a Date or FOREVER, or null while it is off
// (docs/adr/2026-11-05-1849-pause-board-and-pause-hub-pause-new-work-by-hand.md): its picker is the snooze picker's.
// slackEmoji is prEmojiView's input, the emoji picks Hub › Slack's rows draw from as it opens.
export function settingsView({ now, st, rules = [], linear = { set: false }, slack = {}, slackEmoji = { picks: {}, signOff: SIGN_OFF_DEFAULT, line: '' }, pausedUntil = null, overnight = [], reminders = { boards: [], timed: [] } }) {
  const s = st.settings;
  const n = s.notifications;
  const until = snoozedUntil(n, now);
  const queued = st.count ? ` The ${st.count} queued push${st.count === 1 ? ' is' : 'es are'} dropped now.` : '';
  const snoozedTitle = until && `Snoozed ${untilWords(until, now, SNOOZE_FOREVER)}`;
  const pausedTitle = pausedUntil && `Paused ${untilWords(pausedUntil, now, PAUSE_FOREVER)}`;
  return {
    pause: { on: pausedUntil ? { title: pausedTitle } : null, summary: pausedUntil === FOREVER ? 'Paused · forever' : pausedTitle || 'Off', choices: pausedUntil ? null : durationChoices(now, PAUSE_FOREVER) },
    snoozed: until ? { title: snoozedTitle, summary: until === FOREVER ? 'Snoozed · forever' : snoozedTitle } : null,
    device: deviceLine(st, now),
    on: {
      on: n.on,
      sub: n.on ? 'On. Turn off to drop every push, urgent ones too.' : 'Off. Every push is dropped, urgent ones too. Needs you and the badge still update.',
      confirm: `Turn off notifications? Every push is dropped until you turn them back on, urgent ones too.${queued} Needs you and the badge still update.`,
    },
    snooze: n.on && !until ? { choices: durationChoices(now, SNOOZE_FOREVER) } : null,
    weekends: { on: n.weekends_off, sub: 'Pushes wait over Saturday and Sunday until Monday. Urgent ones still go.' },
    nightly: nightlyView(s, now, overnight),
    reminders: remindersView(reminders, now),
    rules,
    linear: linearWords(linear),
    slack: slackWords(slack, now),
    slackEmoji: prEmojiView(slackEmoji),
  };
}

// docs/adr/2026-11-27-1500-hub-settings-lists-and-cancels-every-reminder.md
// Notifications › Reminders: reminders.mjs listReminders' rows grouped by board, the hub's timed ones last as the Hub group,
// each row the card and its kind in words or the text and its time, with what Cancel posts; the row's summary is the count.
const WHEN_WORDS = { done: "When it's done", 'needs-you': 'When it needs you', 'every-stage': 'Every stage' };
function remindersView({ boards, timed }, now) {
  const groups = [
    ...boards.map((b) => ({ title: b.title, rows: b.rows.map((r) => ({ cancel: { route: b.route, key: r.key }, title: `${r.ref} ${r.title}`, sub: WHEN_WORDS[r.when] })) })),
    ...(timed.length ? [{ title: 'Hub', rows: timed.map((r) => ({ cancel: { id: r.id }, title: r.text, sub: `At ${clock(new Date(r.at), now)}`, timed: true })) }] : []),
  ];
  const count = groups.reduce((n, g) => n + g.rows.length, 0);
  return {
    summary: count ? plural(count, 'reminder') : '',
    note: 'Each board keeps its own. A reminder is gone once it has pushed.',
    empty: { title: 'No reminders', sub: 'Tap the bell on a card, or ask the orchestrator to remind you.' },
    groups,
  };
}

// docs/adr/2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md
// What Hub › Slack says of Claude's Slack connector, from the hub's calls to it (slack.mjs slackState): whether it
// answers, when the hub last read the owner's DMs through it, and how many of its runs in the last 24 hours failed
// (docs/adr/2026-12-10-1300-each-slack-connector-run-logs-one-line.md).
function slackWords(slack, now) {
  const read = slack.read_at ? ` · DMs read ${clock(new Date(slack.read_at), now)}` : '';
  const failures = slackFailureRate(slack.runs, now.getTime());
  const rate = failures && ` · ${failures}`;
  const how = 'The hub reaches Slack through Claude’s Slack connector, once a minute, and posts as you through Claude’s app. Connect Slack in claude.ai, signed in on the host.';
  if (slack.error && !(slack.answered_at > slack.failed_at)) {
    const next = slackNextTry(slack);
    const tries = next === null ? '' : ` · next try ${clock(new Date(next), now)}`;
    return { set: true, refused: true, retry: next !== null, title: 'Claude’s Slack connector', down: 'doesn’t answer', sub: `${SLACK_UNREACHABLE[slack.error] || slack.error}${tries}${rate}. ${how}`, summary: `Connector doesn’t answer${rate}` };
  }
  if (!slack.answered_at) return { set: false, title: 'Claude’s Slack connector', sub: `Not reached yet${rate}. ${how}`, summary: `Not reached yet${rate}` };
  return { set: true, title: 'Claude’s Slack connector', sub: `Answers${read}${rate}. ${how}`, summary: `Connector answers${read}${rate}` };
}

// docs/adr/2026-12-04-1300-slack-emoji-are-typed-into-plain-text-fields.md
const EMOJI_TITLES = { approved: 'Approved', merged: 'Merged', closed: 'Closed', received: 'Received', thinking: 'Thinking', waiting: 'Waiting on owner', done: 'Done', signature: 'Signature' };
// What Hub › Slack shows for the PR states' and task statuses' reactions (hub/slack.mjs PR_EMOJI) and the signature, the sign-off line's
// emoji: a row each with its default's name and the name picked over it, empty at the default; the note quotes the
// signature line. picks: readPREmoji's; signOff: readSignOff's; line: signOffLine's.
export function prEmojiView({ picks, signOff, line }) {
  const kinds = { ...PR_EMOJI, signature: { standard: SIGN_OFF_DEFAULT } };
  const chosen = { ...picks, signature: signOff };
  const rows = Object.entries(kinds).map(([kind, { standard }]) => (
    { kind, title: EMOJI_TITLES[kind], standard, name: chosen[kind] && chosen[kind] !== standard ? chosen[kind] : '' }
  ));
  return {
    label: 'Reactions and signature',
    note: `One set for every board. A PR's Slack messages get its state's reaction, each Slack message on a Slack-filed task gets its status's, and every message with Claude’s words ends with the signature, “${line}”. Claude's Slack connector can't remove a reaction, so each new one joins the ones before it.`,
    rows,
  };
}

// sub names keys.label, which board/public/linear-key.js links to keys.url.
const LINEAR_KEYS = { url: 'https://linear.app/settings/account/security', label: 'Linear › Settings › Security & access › Personal API keys' };
function linearWords(linear) {
  const workspace = linear.workspace ? `${linear.workspace} workspace` : '';
  if (!linear.set) return { set: false, title: 'No key', sub: `Make a personal API key in ${LINEAR_KEYS.label}, then paste it here.`, keys: LINEAR_KEYS, summary: 'No key' };
  if (linear.refused) {
    return { set: true, refused: true, title: workspace || 'Linear key', down: 'doesn’t work', sub: `Linear refused the key. Make a new one in ${LINEAR_KEYS.label} and paste it here.`,
      keys: LINEAR_KEYS, summary: workspace ? `Key doesn’t work · ${workspace}` : 'Key doesn’t work' };
  }
  return { set: true, title: workspace, sub: 'Key ••••••••', summary: `Key set · ${workspace}` };
}

// The Overnight work modal ([One nightly time replaces quiet hours, and pushes go only unseen](../docs/adr/2026-12-09-0514-one-nightly-time-replaces-quiet-hours-and-pushes-go-only-unseen.md),
// docs/adr/2026-11-15-0700-quiet-hours-list-the-overnight-work-each-job-on-by-default.md): the nightly time's row and the
// review digest time's, the check cadence's hint, then each job's line and its last run, whose tone is never and off grey, ok green and failed red.
function nightlyView(s, now, jobs) {
  const at = timeOfDay(s.nightly);
  const lastRun = (job) => {
    if (!job.on) return { tone: 'off', text: 'Off' };
    if (!job.last) return { tone: 'never', text: 'Never run' };
    const at = `Last run ${clock(new Date(job.last.at), now)}`;
    if (!job.last.failed) return { tone: 'ok', text: `${at} · ok` };
    return { tone: 'failed', text: `${at} · ${job.last.failed}`, ...(job.last.href ? { href: job.last.href } : {}) };
  };
  return {
    at: s.nightly, summary: at, title: 'Nightly time', sub: 'Overnight work and the daily wake start here.', hint: CHECK_HINT,
    digest: { at: s.digest, title: 'Review digest time', sub: "Reviewers' weekday digest DMs go out from here." },
    jobs: jobs.map((job) => ({ id: job.id, title: job.title, icon: job.icon, sub: job.does({ at }), on: job.on, last: lastRun(job) })),
  };
}
