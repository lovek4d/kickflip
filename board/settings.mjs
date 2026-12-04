// A board's settings: board.json's settings, pause, description and reviewers, its rules, the setup handshake,
// and the board's own entry in the hub's manifest (boardTarget, boardRepoOf). Written through files.mjs
// (docs/adr/2026-11-17-1137-cards-questions-asks-and-settings-leave-store-mjs.md).
import path from 'node:path';
import { appendEvent, listBoards, readManifest, samePath, withManifestLock, writeManifest } from '../hub/boards.mjs';
import { pauseEnd } from '../shared/usage-gate.mjs';
import { settingsFile as hubSettingsFile, BOARD_DEFAULT_KEYS, BOARD_DEFAULT_BUILT_INS, BOARD_DEFAULT_CHOICES, boardDefaultValue, readBoardDefaults, setBoardDefault, read as readHubSettings, update as updateHubSettings } from '../shared/hub-settings.mjs';
import { ticketSource } from './tickets.mjs';
import { LINEAR_NEEDS_KEY, linearStatus, linearWorks } from '../hub/linear.mjs';
import { itemSources, readJSON, readLog, writeJSON } from './files.mjs';
import { followScriptsHome, readPermissions } from './permissions.mjs';
import { kickflipHeld, validBuildTarget } from './build-script.mjs';
import { RuleError, rulesOf, addRule, editRule, removeRule, applyRules, readHubRules, writeHubRules } from '../hub/rules.mjs';
import { BoardError, fail, needSite, text, bool, domId, onlyKeys } from './checks.mjs';
import { loadItem, openKeys } from './cards.mjs';

// The join handshake (docs/adr/2026-10-29-1639-one-board-registry-for-every-hub-feature.md): data/handshake.json
// {ping: {id, at, session}, ack: {id, at} | null, done_at?}, written by hub/boards.mjs handshake.
// A file an older board wrote keeps its ping under `hello`, which reads as the ping.
// The board shows its setup checklist until the session acks the newest ping and the hub's GitHub check reaches it.
const handshakeFile = (site) => path.join(site, 'data', 'handshake.json');
export async function readHandshake(site) {
  const h = await readJSON(handshakeFile(site), null);
  if (!h?.hello) return h;
  const { hello, ...rest } = h;
  return { ...rest, ping: rest.ping || hello };
}

export async function ackPing(site, eventId) {
  needSite(site);
  domId(eventId, 'the event id');
  const event = (await readLog(path.join(site, 'data', 'events.jsonl'))).find((e) => e.id === eventId);
  if (event?.kind !== 'ping' && event?.kind !== 'hello') fail(`no ping event "${eventId}" in this site's data/events.jsonl`);
  const h = (await readHandshake(site)) || {};
  if (h.ping?.id && h.ping.id !== eventId) fail(`"${eventId}" is an older ping; ack the newest, "${h.ping.id}"`);
  await writeJSON(handshakeFile(site), { ...h, ping: h.ping || { id: eventId, at: event.ts, session: null }, ack: { id: eventId, at: new Date().toISOString() } });
  return handshakeFile(site);
}

// The board server marks the checklist done once both pass, so a later broken link shows on the Hub links dot, not as setup.
export async function finishHandshake(site) {
  const h = await readHandshake(site);
  if (h && !h.done_at) await writeJSON(handshakeFile(site), { ...h, done_at: new Date().toISOString() });
}

// Board and item file reviewers share {name, slack_user, dm, github}; dm is '' for a reviewer added since the hub posts
// through Claude's Slack connector, which posts to their Slack user id
// (docs/adr/2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md).
const REVIEWER_FIELDS = { name: /^[^\n]{1,40}$/, slack_user: /^U[A-Z0-9]+$/, dm: /^(D[A-Z0-9]+)?$/, github: /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/ };
export const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
function checkReviewers(list, name) {
  if (!Array.isArray(list)) fail(`${name} must be a JSON array of reviewers`);
  list.forEach((r, i) => {
    const at = `${name}[${i}]`;
    onlyKeys(r, Object.keys(REVIEWER_FIELDS), at);
    for (const [k, re] of Object.entries(REVIEWER_FIELDS)) if (typeof r[k] !== 'string' || !re.test(r[k].trim())) fail(`${at}.${k} must match ${re}`);
    if (list.slice(0, i).some((o) => sameName(o.name, r.name))) fail(`${name} names "${r.name}" twice`);
  });
  return list.map((r) => Object.fromEntries(Object.keys(REVIEWER_FIELDS).map((k) => [k, r[k].trim()])));
}

// The board's list, also written to each item file with an unfinished card, so its open PRs reach the same people.
async function writeReviewers(site, change) {
  const { file, reviewers } = await writeBoardJSON(site, (cfg) => {
    const reviewers = checkReviewers(change(cfg.reviewers || []), 'the reviewers');
    return { set: { reviewers }, reviewers };
  });
  const lines = [];
  const open = await openKeys(site);
  for (const source of await itemSources(site)) {
    const itemFile = await readJSON(source.file, null);
    if (!(itemFile?.items || []).some((it) => open.has(`${source.slug}/${it.id}`))) continue;
    await writeJSON(source.file, { ...itemFile, reviewers });
    lines.push(`item file ${source.slug}: reviewers copied`);
  }
  return { file, lines };
}

export const setReviewers = (site, list) => writeReviewers(site, () => checkReviewers(list, 'the reviewer file'));

// One reviewer or an array; each replaces the board's reviewer of the same name, ignoring case, or is added.
export function addReviewers(site, input) {
  const added = checkReviewers(Array.isArray(input) ? input : [input], 'the reviewer file');
  return writeReviewers(site, (list) => [...list.map((r) => added.find((a) => sameName(a.name, r.name)) || r), ...added.filter((a) => !list.some((r) => sameName(a.name, r.name)))]);
}

export function removeReviewers(site, names) {
  return writeReviewers(site, (list) => {
    const unknown = names.filter((n) => !list.some((r) => sameName(r.name, n)));
    if (unknown.length) fail(`this board has no reviewer ${unknown.map((n) => `"${n}"`).join(', ')}`);
    return list.filter((r) => !names.some((n) => sameName(r.name, n)));
  });
}

// Rules: the hub's in settings.json and this board's in board.json `rules` (../hub/rules.mjs;
// docs/adr/2026-10-29-1639-rules-live-on-settings-at-hub-and-board-level.md). The settings page and the CLI both write board.json,
// so board rule, setting, reviewer and schedule writes (schedules.mjs) run one at a time.
const ruleCall = (fn) => { try { return fn(); } catch (e) { if (e instanceof RuleError) fail(e.message); throw e; } };
export const readBoardRules = async (site) => rulesOf(await readJSON(path.join(site, 'board.json'), {}));

let boardWrites = Promise.resolve();
export const readBoardJSON = (site) => readJSON(path.join(needSite(site), 'board.json'), {});
// change(cfg) → {keys to set in board.json, ...anything else to return}
export function writeBoardJSON(site, change) {
  const write = boardWrites.then(async () => {
    const file = path.join(needSite(site), 'board.json');
    const cfg = await readJSON(file, {});
    const { set, ...result } = change(cfg);
    await writeJSON(file, { ...cfg, ...set });
    return { file, ...result };
  });
  boardWrites = write.catch(() => {});
  return write;
}
const writeBoardRules = (site, change) => writeBoardJSON(site, (cfg) => {
  const result = ruleCall(() => change(rulesOf(cfg)));
  return { set: { rules: result.rules }, ...result };
});

const validGithubLogin = (value) => typeof value === 'string' && /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(value);
export const storedTickets = (value) => { try { return value ? ticketSource(value) : null; } catch { return null; } };
// A board's settings in board.json (docs/adr/2026-10-29-1752-auto-merge-is-a-board-setting-off-by-default.md): auto_merge,
// auto_build, auto_review, idle_notification, stage_splits
// (docs/adr/2026-11-22-2221-an-approved-tasks-splits-land-in-todo-as-staging.md) and pull_issues, off, assigned or all
// (docs/adr/2026-11-27-2345-a-board-pulls-in-open-github-issues-no-task-names.md), each the board's override when board.json sets it, else defaults, Hub
// settings' Board defaults (docs/adr/2026-11-22-0130-the-auto-settings-are-hub-defaults-a-board-can-override.md), skip_draft, off when
// absent (docs/adr/2026-11-04-1913-a-board-can-skip-the-draft.md), prs, on unless false, and on the hub board (board is its listBoards
// entry, `hub: true`) off unless true (opensPRs; docs/adr/2026-11-04-2100-a-land-waits-for-your-merge.md,
// docs/adr/2026-11-05-1100-the-hub-board-shows-landing-and-defaults-to-merge.md), tickets, its one
// ticket source, and github_login, absent when unset or invalid (docs/adr/2026-11-01-1348-a-board-has-one-ticket-source.md),
// and build_target, the `.kickflip/build-<target>` the hub runs, absent for `.kickflip/build`
// (docs/adr/2026-11-05-1823-board-settings-picks-which-build-script-a-board-runs.md), and scripts, kickflip when the
// board runs its scripts from its site's scripts/, absent for the repo's .kickflip/
// (docs/adr/2026-11-17-1451-a-boards-scripts-live-in-its-repo-or-in-kickflip.md).
export const settingsOf = (cfg, board, defaults = readBoardDefaults()) => {
  const tickets = storedTickets(cfg?.tickets);
  const auto = (k) => (boardDefaultValue(k, cfg?.[k]) ? cfg[k] : defaults[k]);
  return { auto_merge: auto('auto_merge'), auto_build: auto('auto_build'), auto_review: auto('auto_review'),
    idle_notification: auto('idle_notification'), stage_splits: auto('stage_splits'), pull_issues: auto('pull_issues'), skip_draft: cfg?.skip_draft === true, prs: board?.hub ? cfg?.prs === true : cfg?.prs !== false,
    ...(tickets ? { tickets } : {}), ...(validGithubLogin(cfg?.github_login) ? { github_login: cfg.github_login } : {}),
    ...(validBuildTarget(cfg?.build_target) ? { build_target: cfg.build_target } : {}),
    ...(kickflipHeld(cfg) ? { scripts: 'kickflip' } : {}) };
};
// The Board defaults a board's board.json overrides: {key: its value} for each it sets.
export const overridesOf = (cfg) => Object.fromEntries(BOARD_DEFAULT_KEYS.filter((k) => boardDefaultValue(k, cfg?.[k])).map((k) => [k, cfg[k]]));
// docs/adr/2026-11-27-2345-a-board-pulls-in-open-github-issues-no-task-names.md: board.json's pull_issues_since, the ISO
// time the owner chose to pull only new issues from (hub/issue-pull.mjs), or null for every open issue.
export const pullSinceOf = (cfg) => (typeof cfg?.pull_issues_since === 'string' && Date.parse(cfg.pull_issues_since) ? cfg.pull_issues_since : null);
const choiceWords = (key) => { const words = BOARD_DEFAULT_CHOICES[key]; return `${words.slice(0, -1).join(', ')} or ${words.at(-1)}`; };
// Pause board (docs/adr/2026-11-05-1849-pause-board-and-pause-hub-pause-new-work-by-hand.md): a shared/usage-gate.mjs
// pauseEnd choice, or off, saved as board.json's paused_until, which readUsageGate reads with the board's dir. It is no
// board setting: the gate, not a settings event, tells the session. → the end as an ISO time or forever, or null.
export async function setBoardPause(site, choice, now = new Date()) {
  let end;
  try { end = pauseEnd(choice, now); } catch (e) { fail(e.message); }
  await writeBoardJSON(site, () => ({ set: { paused_until: end ?? undefined } }));
  return end;
}
export async function readBoardSettings(site) {
  const dir = needSite(site);
  return settingsOf(await readJSON(path.join(dir, 'board.json'), {}), listBoards().find((b) => samePath(b.dir, dir)));
}
// A board's description is the hub's, in its manifest entry, where the router reads it on each request
// (hub/router.mjs routingBoards): description, with description_source, new-board, triage or settings, and
// description_at, the ISO time it was set. → {description, source, at}; source and at are '' for a board whose
// description was set before they were stored.
export const DESCRIPTION_LIMIT = 240;
const manifestRoute = (site) => listBoards().find((b) => samePath(b.dir, needSite(site)))?.route;
export function readBoardDescription(site) {
  const entry = readManifest().sites?.[manifestRoute(site)] || {};
  return { description: String(entry.description || ''), source: entry.description_source || '', at: entry.description_at || '' };
}
// source is where the text came from: 'settings' (Board Settings) or 'triage' (an approved proposal).
export async function saveBoardDescription(site, text, source = 'settings', now = new Date()) {
  const description = String(text ?? '').trim();
  if (!description) fail('A board needs a description');
  if (description.length > DESCRIPTION_LIMIT) fail(`A description is at most ${DESCRIPTION_LIMIT} characters`);
  if (!['settings', 'triage'].includes(source)) fail('a description is set from settings or triage');
  await markDescription(site, { description, description_source: source, description_at: now.toISOString() });
  return readBoardDescription(site);
}

// docs/adr/2026-11-16-2100-overnight-triage-proposes-a-stale-board-description.md
// An overnight triage's proposal to change a board's description is the task titled descriptionProposalTitle(route).
// The manifest entry keeps description_proposal, that task's key, and description_checked_at, when a triage last judged
// the description. A proposal is open while its task isn't Done; closing the task ends it, with nothing to clear.
const DESCRIPTION_CHECK_DAYS = 7;
const descriptionProposalTitle = (route) => `chore(board): update /${route}'s description`;
async function openProposal(site, entry) {
  const key = entry.description_proposal;
  if (!key) return null;
  try { return (await loadItem(site, key)).item.lane === 'done' ? null : key; } catch (e) { if (e instanceof BoardError) return null; throw e; }
}
// → {description, source, at, checked, proposal}: checked is when a triage last judged it ('' never), proposal the open
// proposal's task key, else null.
export async function describeBoard(site) {
  const entry = readManifest().sites?.[manifestRoute(site)] || {};
  return { ...readBoardDescription(site), checked: entry.description_checked_at || '', proposal: await openProposal(site, entry) };
}
// Whether tonight's overnight triage judges the description: the board is in the hub's manifest, no proposal is open,
// and the description is empty or neither set nor checked in DESCRIPTION_CHECK_DAYS.
export async function descriptionDue(site, now = new Date()) {
  if (!manifestRoute(site)) return false;
  const { description, at, checked, proposal } = await describeBoard(site);
  if (proposal) return false;
  if (!description) return true;
  const last = Math.max(Date.parse(at) || 0, Date.parse(checked) || 0);
  return now.getTime() - last >= DESCRIPTION_CHECK_DAYS * 86400000;
}
export async function markDescription(site, fields) {
  const route = manifestRoute(site) || fail('this board isn’t in the hub’s manifest');
  await withManifestLock(async () => {
    const manifest = readManifest();
    manifest.sites[route] = { ...manifest.sites[route], ...fields };
    await writeManifest(manifest);
  });
}
// A triage that judged the description still right records when, so the next check is DESCRIPTION_CHECK_DAYS away.
export async function checkedDescription(site, now = new Date()) {
  await markDescription(site, { description_checked_at: now.toISOString() });
  return describeBoard(site);
}
// item add of a proposal's title: refused while one is open; → the board's route when the title is this board's proposal.
export async function refuseSecondProposal(site, title) {
  const route = site && manifestRoute(site);
  if (!route || String(title).trim() !== descriptionProposalTitle(route)) return null;
  const entry = readManifest().sites[route];
  const open = await openProposal(site, entry);
  if (open) fail(`/${route} already has an open description proposal, ${open}; it ends when that task closes`);
  return route;
}
// Whether cards on a board open PRs: a board on GitHub that builds from its shared clone, not its folder
// (hub/boards.mjs buildsLocally), or the hub board, which builds from its folder, with its PRs setting on (Landing is
// Draft PR or Ready PR; docs/adr/2026-11-05-1100-the-hub-board-shows-landing-and-defaults-to-merge.md). board is a
// listBoards entry or hub/board-repo.mjs boardRepo's answer, settings settingsOf's.
export const opensPRs = (board, settings) => Boolean(board?.github) && (!board.local || board.hub === true) && settings.prs;

// changes {auto_merge?: boolean | null, auto_build?: boolean | null, auto_review?: boolean | null, idle_notification?: boolean | null, stage_splits?: boolean | null,
// pull_issues?: off | assigned | all | null (null drops the override, so the board takes the hub's Board default),
// pull_issues_since?: now | null (now marks the pull to take only issues opened from now, null takes every open one), skip_draft?: boolean, prs?: boolean, tickets?: source, github_login?: login | null, build_target?: target | null, scripts?: 'repo' | 'kickflip'} → {file, settings, changed}; changed lists the keys whose value moved.
// PRs off on a board on GitHub that builds from its shared clone needs its Push main switch on, since each land there
// then pushes main (permissions.mjs pushMain). Each save drops tool_use, the retired Tool use setting, which nothing
// reads since the orchestrator always works as High (docs/adr/2026-11-19-1000-the-orchestrator-always-works-as-high.md),
// and claude_model, a board's old Builders choice, which
// nothing reads since models are the hub's alone (docs/adr/2026-11-18-0800-models-and-land-tests-are-hub-settings-only.md),
// and max_implementers and max_serves, its old Maximum tasks in progress and Maximum parallel serves, which are the
// hub's alone (docs/adr/2026-11-19-0602-one-hub-wide-build-cap-boards-take-turns.md,
// docs/adr/2026-11-19-0800-every-hub-limit-takes-the-same-turns.md).
export async function saveBoardSettings(site, changes) {
  onlyKeys(changes, ['auto_merge', 'auto_build', 'auto_review', 'idle_notification', 'stage_splits', 'pull_issues', 'pull_issues_since', 'skip_draft', 'prs', 'tickets', 'github_login', 'build_target', 'scripts'], 'the settings');
  if (!Object.keys(changes).length) fail('the settings name nothing to change');
  changes = { ...changes };
  for (const [k, v] of Object.entries(changes)) {
    if (k === 'tickets') {
      // None is stored as no tickets key (docs/adr/2026-11-09-1500-a-task-is-a-card-with-no-ticket-keyed-t-n.md).
      try { changes.tickets = ticketSource(v) ?? undefined; } catch (e) { fail(e.message); }
      if (changes.tickets?.source === 'linear' && !linearWorks()) fail(LINEAR_NEEDS_KEY);
      // Issues need a repo on GitHub, as Board Settings' Tickets row shows (dialogs.js ticketsControl).
      const board = changes.tickets?.source === 'github' && site ? listBoards().find((b) => samePath(b.dir, site)) : null;
      if (board && !board.github) fail('GitHub issues need the board’s repo on GitHub, and this board’s repo isn’t; pick none or linear');
    }
    else if (k === 'github_login') {
      if (v === '' || v === null) changes.github_login = undefined;
      else if (!validGithubLogin(v)) fail('github_login must be a GitHub login');
    } else if (k === 'build_target') {
      if (v === null) changes.build_target = undefined;
      else if (!validBuildTarget(v)) fail('build_target must name .kickflip/build-<target>: letters, digits, ".", "_" or "-", or null for .kickflip/build');
    } else if (k === 'scripts') {
      if (!['repo', 'kickflip'].includes(v)) fail('scripts must be repo or kickflip');
      if (v === 'repo') changes.scripts = undefined;
    } else if (v === null && BOARD_DEFAULT_KEYS.includes(k)) changes[k] = undefined;
    else if (BOARD_DEFAULT_CHOICES[k]) { if (!BOARD_DEFAULT_CHOICES[k].includes(v)) fail(`${k} takes ${choiceWords(k)}, or null for the hub’s`); }
    else if (k === 'pull_issues_since') {
      if (v !== 'now' && v !== null) fail('pull_issues_since takes now or null');
      changes.pull_issues_since = v === 'now' ? new Date().toISOString() : undefined;
    } else bool(v, k);
  }
  if (changes.prs === false) {
    const board = site ? listBoards().find((b) => samePath(b.dir, site)) : null;
    if (board?.github && !board.local && !(await readPermissions(board.owner?.repo)).pushMain) fail('Merge lands each task on main and pushes it, so turn on Push main after a land first');
  }
  let from;
  const saved = await writeBoardJSON(site, (cfg) => {
    const board = site ? listBoards().find((b) => samePath(b.dir, site)) : null;
    const before = settingsOf(cfg, board);
    from = before.scripts || 'repo';
    const settings = settingsOf({ ...cfg, ...changes }, board);
    return { set: { ...changes, claude_model: undefined, tool_use: undefined, max_implementers: undefined, max_serves: undefined }, settings, changed: Object.keys(changes).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(settings[k])) };
  });
  // A move of the scripts' home keeps an on Run release script switch on, for the new home's release script.
  const folder = saved.changed.includes('scripts') ? listBoards().find((b) => samePath(b.dir, site))?.owner?.repo : null;
  if (folder) await followScriptsHome(folder, site, from);
  return saved;
}
// Once Hub has no Linear key, each board in the manifest on Linear falls back to no ticket source, and its session
// hears of it as any source change, by a settings event. Its old cards keep their Linear tickets. Run by the hub as it
// starts and when Hub settings removes the key
// (docs/adr/2026-11-04-0227-every-new-card-gets-a-ticket-in-the-boards-current-source.md). → one line per board moved
export async function fallBackFromLinear() {
  if (linearStatus().set) return [];
  const lines = [];
  for (const board of listBoards()) {
    if ((await readBoardSettings(board.dir)).tickets?.source !== 'linear') continue;
    await saveBoardSettings(board.dir, { tickets: { source: 'none' } });
    await appendEvent(board, 'settings', { tickets: null });
    lines.push(`/${board.route} fell back to no ticket source: Hub has no Linear key`);
  }
  return lines;
}
// The CLI's `settings set <name> <value>`; names are the board.json keys with "-" for "_".
export async function setBoardSetting(site, name, value) {
  const key = String(name).replace(/-/g, '_');
  const names = ['auto_merge', 'auto_build', 'auto_review', 'idle_notification', 'stage_splits', 'pull_issues', 'pull_issues_since', 'skip_draft', 'prs', 'github_login', 'tickets', 'build_target', 'scripts'];
  if (!names.includes(key)) fail(`no board setting "${name}"; settings are ${names.map((k) => k.replace(/_/g, '-')).join(', ')}`);
  if (key === 'tickets') {
    let tickets;
    try { tickets = JSON.parse(value); } catch { fail('settings set tickets takes the source as JSON, such as {"source":"github"}'); }
    const { file, settings } = await saveBoardSettings(site, { tickets });
    return { file, lines: settingsLines({ tickets: settings.tickets }) };
  }
  if (key === 'github_login') {
    const { file, settings } = await saveBoardSettings(site, { github_login: value });
    return { file, lines: [`github-login ${settings.github_login || 'unset'}`] };
  }
  if (key === 'build_target') {
    const { file, settings } = await saveBoardSettings(site, { build_target: value === 'default' ? null : value });
    return { file, lines: [`build-target ${settings.build_target || 'default'}`] };
  }
  if (key === 'scripts') {
    const { file, settings } = await saveBoardSettings(site, { scripts: value });
    return { file, lines: [`scripts ${settings.scripts || 'repo'}`] };
  }
  if (key === 'pull_issues_since') {
    if (!['now', 'all'].includes(value)) fail(`settings set ${name} takes now or all, not "${value}"`);
    const { file } = await saveBoardSettings(site, { pull_issues_since: value === 'now' ? 'now' : null });
    return { file, lines: [`${name} ${value}`] };
  }
  if (BOARD_DEFAULT_CHOICES[key]) {
    if (![...BOARD_DEFAULT_CHOICES[key], 'default'].includes(value)) fail(`settings set ${name} takes ${choiceWords(key)}, or default for the hub’s, not "${value}"`);
    const { file, settings } = await saveBoardSettings(site, { [key]: value === 'default' ? null : value });
    return { file, lines: [`${name} ${value === 'default' ? `default (${settings[key]})` : settings[key]}`] };
  }
  const overridable = BOARD_DEFAULT_KEYS.includes(key);
  if (!['on', 'off', ...(overridable ? ['default'] : [])].includes(value)) fail(`settings set ${name} takes on or off${overridable ? ', or default for the hub’s' : ''}, not "${value}"`);
  const { file, settings } = await saveBoardSettings(site, { [key]: value === 'default' ? null : value === 'on' });
  const word = settings[key] ? 'on' : 'off';
  return { file, lines: [`${name} ${value === 'default' ? `default (${word})` : word}`] };
}
// Hub settings' Board defaults row for key: saves the hub's value, then tells each board that takes it, with no override,
// as Board Settings' toggle would (server.mjs POST /api/settings): a settings event, but none for SILENT_DEFAULTS, and check-github when auto_merge turned on. A board whose value didn't move hears
// nothing. from, for pull_issues turned on from off, is the owner's answer to the backlog ask: now marks each board that
// takes it to pull only issues opened from now (board.json pull_issues_since), all drops the mark.
// → one `/<route>: <key> <value>` line per board that takes it, saying so when its events couldn't be added.
// Throws setBoardDefault's {status: 400} for another key or value.
// The Board defaults no session acts on, so a change wakes none: idle_notification, which only the board server acts on,
// stage_splits, which item add checks as it files (cards.mjs), and pull_issues, which the hub's poll acts on.
export const SILENT_DEFAULTS = ['idle_notification', 'stage_splits', 'pull_issues'];
const valueWord = (v) => (typeof v === 'boolean' ? (v ? 'on' : 'off') : v);
export async function saveBoardDefault(key, value, { from, now = new Date() } = {}) {
  if (from !== undefined && (key !== 'pull_issues' || !['now', 'all'].includes(from))) throw Object.assign(new Error('from goes with pull-issues, as now or all'), { status: 400 });
  const before = readBoardDefaults();
  const saved = await setBoardDefault(key, value);
  const turnedOn = key === 'pull_issues' && before.pull_issues === 'off' && saved !== 'off' && from !== undefined;
  const lines = [];
  for (const board of listBoards()) {
    if (key in overridesOf(await readBoardJSON(board.dir))) continue;
    const line = `/${board.route}: ${key.replace(/_/g, '-')} ${valueWord(saved)}${turnedOn ? (from === 'now' ? ', new issues from now' : ', every open issue') : ''}`;
    try {
      if (turnedOn) await writeBoardJSON(board.dir, () => ({ set: { pull_issues_since: from === 'now' ? now.toISOString() : undefined } }));
      if (before[key] !== saved && !SILENT_DEFAULTS.includes(key)) await appendEvent(board, 'settings', { [key]: saved });
      if (before[key] !== saved && key === 'auto_merge' && saved) await appendEvent(board, 'check-github', { reason: 'auto-merge' });
      lines.push(line);
    } catch (e) { lines.push(`${line}, but its session wasn't told (${e.message})`); }
  }
  return lines;
}

// docs/adr/2026-11-22-0130-the-auto-settings-are-hub-defaults-a-board-can-override.md
// Once, before settings.json has boardDefaults: the hub defaults start at the built-ins, so each board in the manifest
// drops the Board defaults keys it stores at their built-in, off, and keeps the rest as overrides. → one line per board changed
export async function migrateBoardDefaults() {
  if (readHubSettings().boardDefaults) return [];
  const lines = [];
  for (const board of listBoards()) {
    const stored = await readBoardJSON(board.dir);
    const atBuiltIn = (cfg) => BOARD_DEFAULT_KEYS.filter((k) => cfg[k] === false && BOARD_DEFAULT_BUILT_INS[k] === false);
    if (!atBuiltIn(stored).length) continue;
    const { dropped } = await writeBoardJSON(board.dir, (cfg) => {
      const dropped = atBuiltIn(cfg);
      return { set: Object.fromEntries(dropped.map((k) => [k, undefined])), dropped };
    });
    if (dropped.length) lines.push(`/${board.route}: ${dropped.map((k) => k.replace(/_/g, '-')).join(' and ')} follow${dropped.length > 1 ? '' : 's'} the hub default`);
  }
  await updateHubSettings((file) => ({ ...file, boardDefaults: file.boardDefaults || {} }));
  return lines;
}
export const settingsLines = (settings) => Object.entries(settings).map(([k, v]) => `setting ${k.replace(/_/g, '-')} ${k === 'tickets' ? JSON.stringify(v ?? { source: 'none' }) : k === 'github_login' ? v : k === 'scripts' ? v || 'repo' : k === 'build_target' ? v || 'default' : BOARD_DEFAULT_CHOICES[k] ? v : v ? 'on' : 'off'}`);

// change(list) → {rules, rule} from hub/rules.mjs; → {file, lines} naming the rule's id.
async function changeRules(site, hub, change) {
  const r = hub ? ruleCall(() => change(readHubRules())) : await writeBoardRules(site, change);
  if (hub) { try { await writeHubRules(r.rules); } catch (e) { if (e instanceof RuleError) fail(e.message); throw e; } }
  return { file: hub ? hubSettingsFile() : r.file, lines: [`id ${r.rule.id}`] };
}

// An id given without --hub that names a hub rule, or the reverse, says which flag it needed.
async function checkRuleId(site, id, hub) {
  const ids = (list) => list.map((r) => r.id);
  if (!hub) needSite(site);
  const [mine, other] = hub ? [ids(readHubRules()), site ? ids(await readBoardRules(site)) : []] : [ids(await readBoardRules(site)), ids(readHubRules())];
  if (mine.includes(id)) return;
  fail(`no ${hub ? 'hub' : 'board'} rule "${id}"${other.includes(id) ? `; it is a ${hub ? 'board' : 'hub'} rule, so ${hub ? 'drop' : 'pass'} --hub` : ''}`);
}

// The hub rules, then this board's with --site: one `<hub|board> <id> <owner|claude> <text>` line each.
export async function listRules(site) {
  const line = (scope) => (r) => `${scope} ${r.id} ${r.by === 'claude' ? 'claude' : 'owner'} ${r.text}`;
  return { lines: [...readHubRules().map(line('hub')), ...(site ? (await readBoardRules(site)).map(line('board')) : [])] };
}

export function addRuleTo(site, { text, hub = false, by }) {
  if (!hub) needSite(site);
  return changeRules(site, hub, (list) => addRule(list, { text, by }));
}

export async function editRuleIn(site, id, { text, hub = false }) {
  await checkRuleId(site, id, hub);
  return changeRules(site, hub, (list) => editRule(list, id, text));
}

export async function removeRuleFrom(site, id, { hub = false }) {
  await checkRuleId(site, id, hub);
  return changeRules(site, hub, (list) => removeRule(list, id));
}

// Board Settings' save (server.mjs POST /api/rules). → {file, rules, changes}
export const saveBoardRules = (site, incoming, base) => writeBoardRules(site, (list) => applyRules(list, incoming, base));

export const boardRepoOf = (site, itemFile) => (site && listBoards().find((b) => samePath(b.dir, site))?.github) || itemFile.repo;

export const boardTarget = (site) => listBoards().find((b) => samePath(b.dir, site)) ?? { dir: site };
