// A board's settings: board.json's settings, description and reviewer picks, its rules, the setup handshake,
// and the board's own entry in the hub's manifest (boardTarget, boardRepoOf). Written through files.mjs
// (docs/adr/2026-11-17-1137-cards-questions-asks-and-settings-leave-store-mjs.md).
import { realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appendEvent, listBoards, readManifest, samePath, withManifestLock, writeManifest } from '../hub/boards.mjs';
import { settingsFile as hubSettingsFile, AUTONOMOUS_KEYS, BOARD_DEFAULT_KEYS, BOARD_DEFAULT_CHOICES, boardDefaultValue, readBoardDefaults, setBoardDefault } from '../shared/hub-settings.mjs';
import { ticketSource } from '../tickets/tickets.mjs';
import { LINEAR_NEEDS_KEY, linearStatus, linearWorks } from '../tickets/linear.mjs';
import { HUB, asActor } from './actor.mjs';
import { boardConfig, editJSON, readEvents, readJSON } from './files.mjs';
import { isOver } from './is-over.mjs';
import { entryName, takesEntry } from './made.mjs';
import { boardTimes, hubTimes, savedSettings } from './page-changes.mjs';
import { MAIN_BUILD_STARTED, validBuildTarget } from './build-script.mjs';
import { RuleError, rulesOf, addRule, editRule, removeRule, applyRules, audienceWord, orchestratorChanges, readHubRules, writeHubRules } from '../hub/rules.mjs';
import { BoardError, fail, needSite, bool, domId, onlyKeys } from './checks.mjs';
import { pickedReviewers, readReviewerList, reviewerNamed } from '../shared/reviewer-list.mjs';
// [A board command loads the store only when it reads the cards](../docs/adr/2026-12-09-2316-a-board-command-loads-the-store-only-when-it-reads-the-cards.md):
// cards.mjs loads when a setting reads the cards, so reading the settings stays out of the store's import cycle.
const cards = () => import('./cards.mjs');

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
  const event = (await readEvents(site)).find((e) => e.id === eventId);
  if (event?.kind !== 'ping' && event?.kind !== 'hello') fail(`no ping event "${eventId}" in this site's data/events.jsonl`);
  await editJSON(handshakeFile(site), (h) => {
    const ping = h.ping || h.hello || { id: eventId, at: event.ts, session: null };
    if (ping.id && ping.id !== eventId) fail(`"${eventId}" is an older ping; ack the newest, "${ping.id}"`);
    delete h.hello;
    Object.assign(h, { ping, ack: { id: eventId, at: new Date().toISOString() } });
  });
  return handshakeFile(site);
}

// The board server marks the checklist done once both pass, so a later broken link shows on the Hub links dot, not as setup.
// It closes only for the ping there now: one sent since the caller read the ack keeps it open. → whether it is done
export const finishHandshake = (site) => editJSON(handshakeFile(site), (h) => {
  const ping = h.ping || h.hello;
  if (ping?.id && h.ack?.id === ping.id) h.done_at ||= new Date().toISOString();
  return Boolean(h.done_at);
});

// The setup checklist after a join's handshake (hub/boards.mjs handshake), or null: when the board never had one, or
// once the session acked the newest ping and the GitHub link passed, which marks it done for good. A board on another
// git remote has no GitHub link, so no github step. links: the board's (hub/boards.mjs linksOf), null when unknown.
export async function setupOf(site, links) {
  const h = await readHandshake(site);
  if (!h?.ping?.id || h.done_at) return null;
  const github = links?.find((l) => l.link === 'github');
  const steps = { events: h.ack?.id === h.ping.id, ...(github || !links ? { github: Boolean(github?.ok) } : {}) };
  if (!steps.events || steps.github === false) return steps;
  return await finishHandshake(site) ? null : { ...steps, events: false };
}

// [Each hub keeps one reviewer list that boards pick from](../docs/adr/2026-12-17-1337-each-hub-keeps-one-reviewer-list-that-boards-pick-from.md)
// board.json reviewer_picks [id]: the people of the hub's reviewer list this board picks (shared/reviewer-list.mjs).
// change(picks, list) → the picks to write; each must be on the list. → {file, before, after}, the picked reviewers
export const writeReviewerPicks = (site, change) => writeBoardJSON(site, (cfg) => {
  const list = readReviewerList();
  const ids = new Set(change(cfg.reviewer_picks || [], list));
  const unknown = [...ids].filter((id) => !list.some((r) => r.id === id));
  if (unknown.length) fail(`the hub's reviewers have no ${unknown.join(', ')}`);
  const reviewer_picks = list.filter((r) => ids.has(r.id)).map((r) => r.id);
  return { set: { reviewer_picks }, before: pickedReviewers(cfg, list), after: pickedReviewers({ reviewer_picks }, list) };
});

// Board Settings' Reviewers Save: ticks {id: whether this board picks them now}, the ones it changed; the rest stay.
// One ticked or unticked elsewhere since stays so (made.mjs takesEntry). → as writeReviewerPicks
export async function tickReviewers(site, ticks) {
  const sent = Object.entries(ticks ?? {});
  // A save left retrying by a page older than ticks carries none.
  if (!sent.length) fail('No ticks came with this save, as from an older page. Tick the reviewers again, then Save.');
  if (!sent.every(([, on]) => typeof on === 'boolean')) fail('Send ticks, {id: true or false}, one per reviewer ticked or unticked.');
  return writeReviewerPicks(site, (picks) => {
    const taken = new Map(sent.filter(([id]) => takesEntry(id)));
    return [...picks.filter((id) => taken.get(id) !== false), ...[...taken].filter(([, on]) => on).map(([id]) => id)];
  });
}

// The CLI's `reviewers set|add|remove`: names on the hub's reviewer list, each its name ignoring case, its Slack member
// or its GitHub login, which replace, join or leave the board's picks. → {lines}
export async function pickReviewers(site, how, names) {
  let told = [];
  const { after } = await writeReviewerPicks(site, (picks, list) => {
    const ids = names.map((n) => reviewerNamed(list, n).id);
    // A set says of everyone on the list whether they are picked.
    told = how === 'set' ? list.map((r) => r.id) : ids;
    return how === 'set' ? ids : how === 'add' ? [...picks, ...ids] : picks.filter((id) => !ids.includes(id));
  });
  await savedSettings(boardTimes(site), told.map((id) => entryName(PAGE_NAMES.reviewer_picks, id)));
  return { lines: [`reviewers: ${after.map((r) => r.name).join(', ') || 'none'}`] };
}

// `reviewers list`: the hub's list, one "<picked|-> <name> · Slack <member|none> · GitHub <login|none>" line each.
export async function listReviewers(site) {
  const picks = new Set((await readBoardJSON(site)).reviewer_picks || []);
  const list = readReviewerList();
  return { lines: list.length ? list.map((r) => `${picks.has(r.id) ? 'picked' : '-'} ${r.name} · Slack ${r.slack_user || 'none'} · GitHub ${r.github || 'none'}`)
    : ["the hub's reviewer list is empty: add people in Hub settings › Reviewers"] };
}

// Rules: the hub's in settings.json and this board's in board.json `rules` (../hub/rules.mjs;
// docs/adr/2026-10-29-1639-rules-live-on-settings-at-hub-and-board-level.md). The settings page and the CLI both write board.json,
// so board rule, setting, reviewer and schedule writes (schedules.mjs) are edits of it. A process makes its own in the
// order they were asked for, which the file's lock alone doesn't keep.
const ruleCall = (fn) => { try { return fn(); } catch (e) { if (e instanceof RuleError) fail(e.message); throw e; } };
export const readBoardRules = async (site) => rulesOf(await readJSON(path.join(site, 'board.json'), {}));

// The name Board Settings' change to each board.json key sends (public/view-settings.js). A key with no control there,
// and schedules, whose changes name their schedule (schedules.mjs), have none here.
const PAGE_NAMES = {
  ...Object.fromEntries([...BOARD_DEFAULT_KEYS, 'prs', 'tickets', 'build_target'].map((key) => [key, `api/settings ${key}`])),
  // Landing's one control saves both.
  skip_draft: 'api/settings prs',
  // Sent with the tap that turns Pull in issues on.
  pull_issues_since: 'api/settings pull_issues',
  reviewer_picks: 'api/reviewers',
  rules: 'api/rules',
};
let boardWrites = Promise.resolve();
export const readBoardJSON = (site) => readJSON(path.join(needSite(site), 'board.json'), {});
// change(cfg), on board.json as it is under its lock → {set: the keys to set in it, ...anything else to return}. options
// are editJSON's. Each setting named in set is recorded as changed now (page-changes.mjs), moved or not: an older change
// to it may still be on its way from a page.
export function writeBoardJSON(site, change, options) {
  const write = boardWrites.then(async () => {
    const file = path.join(needSite(site), 'board.json');
    let names = [];
    const out = await editJSON(file, (cfg) => {
      const { set, ...result } = change(cfg);
      names = Object.keys(set).flatMap((key) => PAGE_NAMES[key] ?? []);
      Object.assign(cfg, set);
      return { file, ...result };
    }, options);
    await savedSettings(boardTimes(site), names);
    return out;
  });
  boardWrites = write.catch(() => {});
  return write;
}
// docs/adr/2026-12-08-0430-a-board-copied-under-another-home-runs-inert.md
// board.json `home` is the real path of the HOME the board was made or joined under (hub/board-site.mjs boardFiles).
// A board running under another HOME is a copy, such as one a builder made to test
// or profile the board: it pulls, builds, lands and runs nothing and calls no hub, and nothing switches that off.
export const homeStamp = (home = os.homedir()) => realpathSync(home);
// → the line a copy refuses with, or null for a board under its own HOME or with no stamp
export async function copyLine(site, home = os.homedir()) {
  const stamped = (await readJSON(path.join(site, 'board.json'), {})).home;
  if (!stamped || stamped === homeStamp(home)) return null;
  return `this board is a copy made under another HOME (its board.json home is ${stamped}, and it runs under ${homeStamp(home)}): a copy builds, lands and runs nothing, and calls no hub`;
}
export async function refuseCopy(site, home) {
  const line = await copyLine(site, home);
  if (line) fail(line);
}
const writeBoardRules = (site, change) => writeBoardJSON(site, (cfg) => {
  const result = ruleCall(() => change(rulesOf(cfg)));
  return { set: { rules: result.rules }, ...result, changes: orchestratorChanges(rulesOf(cfg), result.rules) };
});

const validGithubLogin = (value) => typeof value === 'string' && /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(value);
// [Landing shows on every board on a Git repo](../docs/adr/2026-12-25-0602-landing-shows-on-every-board-on-a-git-repo.md)
// Whether a board's Landing is Draft PR or Ready PR, so its cards open PRs: with its repo on GitHub, board.json's prs,
// which when unset is on for a board on the hub's clone and off for one on the owner's folder (hub/boards.mjs
// buildsLocally). board is a listBoards entry or hub/board-repo.mjs boardRepo's answer; with none, prs as it is stored.
const opensPRs = (cfg, board) => (board && !board.github ? false : board?.local ? cfg?.prs === true : cfg?.prs !== false);
export const storedTickets = (value) => { try { return value ? ticketSource(value) : null; } catch { return null; } };
// A board's settings in board.json (docs/adr/2026-10-29-1752-auto-merge-is-a-board-setting-off-by-default.md): auto_merge,
// auto_close
// ([The Close switch lets the orchestrator mark a task Done](../docs/adr/2026-12-14-0230-the-close-switch-lets-the-orchestrator-mark-a-task-done.md)), auto_start
// ([Auto implement stages any task the orchestrator judges ready](../docs/adr/2026-12-14-1010-auto-implement-stages-any-task-the-orchestrator-judges-ready.md)), pull_issues, off, assigned or all
// (docs/adr/2026-11-27-2345-a-board-pulls-in-open-github-issues-no-task-names.md) and linear_mirror
// (docs/adr/2026-12-07-0100-a-board-can-mirror-each-tasks-thread-on-its-linear-issue.md), each the board's override when board.json sets it, else defaults, Hub
// settings' Board defaults (docs/adr/2026-11-22-0130-the-auto-settings-are-hub-defaults-a-board-can-override.md), skip_draft, off when
// absent (docs/adr/2026-11-04-1913-a-board-can-skip-the-draft.md), prs, whether its Landing opens PRs (opensPRs, of
// board, its listBoards entry; docs/adr/2026-11-04-2100-a-land-waits-for-your-merge.md), tickets, its one
// ticket source, and github_login, absent when unset or invalid (docs/adr/2026-11-01-1348-a-board-has-one-ticket-source.md),
// and build_target, the `.kickflip/build-<target>` the hub runs, absent for `.kickflip/build`
// (docs/adr/2026-11-05-1823-board-settings-picks-which-build-script-a-board-runs.md), and release_status, that its release script has a status step, absent when it is off
// ([A release script reports its release's state](../docs/adr/2026-12-21-0720-a-release-script-reports-its-releases-state.md)).
export const settingsOf = (cfg, board, defaults = readBoardDefaults()) => {
  const tickets = storedTickets(cfg?.tickets);
  const auto = (k) => (boardDefaultValue(k, cfg?.[k]) ? cfg[k] : defaults[k]);
  return { auto_merge: auto('auto_merge'), auto_close: auto('auto_close'), auto_start: auto('auto_start'), pull_issues: auto('pull_issues'), linear_mirror: auto('linear_mirror'), skip_draft: cfg?.skip_draft === true, prs: opensPRs(cfg, board),
    ...(tickets ? { tickets } : {}), ...(validGithubLogin(cfg?.github_login) ? { github_login: cfg.github_login } : {}),
    ...(validBuildTarget(cfg?.build_target) ? { build_target: cfg.build_target } : {}), ...(cfg?.release_status === true ? { release_status: true } : {}) };
};
// The Board defaults a board's board.json overrides: {key: its value} for each it sets.
export const overridesOf = (cfg) => Object.fromEntries(BOARD_DEFAULT_KEYS.filter((k) => boardDefaultValue(k, cfg?.[k])).map((k) => [k, cfg[k]]));
const choiceWords = (key) => { const words = BOARD_DEFAULT_CHOICES[key]; return `${words.slice(0, -1).join(', ')} or ${words.at(-1)}`; };
export async function readBoardSettings(site) {
  const dir = needSite(site);
  return settingsOf(await readJSON(path.join(dir, 'board.json'), {}), listBoards().find((b) => samePath(b.dir, dir)));
}
// The ids of the reviewers a task of the board gets at its first handover (review.mjs fillReviewers), or null on a board
// that opens no PRs, whose tasks get none.
export const defaultReviewers = async (site) => ((await readBoardSettings(site)).prs ? (await boardConfig(site)).reviewer_picks ?? [] : null);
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
  await savedSettings(boardTimes(site), ['api/description']);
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
  try { return isOver((await (await import('./done-archive.mjs')).readItem(site, key)).item) ? null : key; } catch (e) { if (e instanceof BoardError) return null; throw e; }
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
// changes {auto_merge?: boolean | null, auto_close?: boolean | null, auto_start?: boolean | null,
// pull_issues?: off | assigned | all | null (null drops the override, so the board takes the hub's Board default),
// linear_mirror?: boolean | null, pull_issues_since?: now | null (now marks the pull to take only issues opened from now, null takes every open one), skip_draft?: boolean, prs?: boolean, tickets?: source, github_login?: login | null, release_status?: boolean, build_target?: target | null} → {file, settings, changed}; changed lists the keys whose value moved.
export async function saveBoardSettings(site, changes) {
  onlyKeys(changes, ['auto_merge', 'auto_close', 'auto_start', 'pull_issues', 'pull_issues_since', 'linear_mirror', 'skip_draft', 'prs', 'tickets', 'github_login', 'release_status', 'build_target'], 'the settings');
  if (!Object.keys(changes).length) fail('the settings name nothing to change');
  changes = { ...changes };
  const board = site ? listBoards().find((b) => samePath(b.dir, site)) : null;
  for (const [k, v] of Object.entries(changes)) {
    if (k === 'tickets') {
      // None is stored as no tickets key (docs/adr/2026-11-09-1500-a-task-is-a-card-with-no-ticket-keyed-t-n.md).
      try { changes.tickets = ticketSource(v) ?? undefined; } catch (e) { fail(e.message); }
      if (changes.tickets?.source === 'linear' && !linearWorks()) fail(LINEAR_NEEDS_KEY);
      // Issues need a repo on GitHub, as Board Settings' External tickets picker shows (tickets-control.js ticketsControl).
      if (changes.tickets?.source === 'github' && board && !board.github) fail('GitHub issues need the board’s repo on GitHub, and this board’s repo isn’t; pick none or linear');
    }
    else if (k === 'github_login') {
      if (v === '' || v === null) changes.github_login = undefined;
      else if (!validGithubLogin(v)) fail('github_login must be a GitHub login');
    } else if (k === 'build_target') {
      if (v === null) changes.build_target = undefined;
      else if (!validBuildTarget(v)) fail('build_target must name .kickflip/build-<target>: letters, digits, ".", "_" or "-", or null for .kickflip/build');
    } else if (v === null && BOARD_DEFAULT_KEYS.includes(k)) changes[k] = undefined;
    else if (BOARD_DEFAULT_CHOICES[k]) { if (!BOARD_DEFAULT_CHOICES[k].includes(v)) fail(`${k} takes ${choiceWords(k)}, or null for the hub’s`); }
    else if (k === 'pull_issues_since') {
      if (v !== 'now' && v !== null) fail('pull_issues_since takes now or null');
      changes.pull_issues_since = v === 'now' ? new Date().toISOString() : undefined;
    } else bool(v, k);
    if (k === 'prs' && v === true && board && !board.github) fail('pull requests need the board’s repo on GitHub, and this board’s repo isn’t, so its Landing is Merge');
  }
  return writeBoardJSON(site, (cfg) => {
    const before = settingsOf(cfg, board);
    const settings = settingsOf({ ...cfg, ...changes }, board);
    return { set: changes, settings, changed: Object.keys(changes).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(settings[k])) };
  });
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
    await asActor(HUB, () => saveBoardSettings(board.dir, { tickets: { source: 'none' } }));
    await appendEvent(board, 'settings', { tickets: null });
    lines.push(`/${board.route} fell back to no ticket source: Hub has no Linear key`);
  }
  return lines;
}
// The CLI's `settings set <name> <value>`; names are the board.json keys with "-" for "_". It refuses every Autonomous
// switch, which only the owner's tap on a settings page changes (shared/hub-settings.mjs AUTONOMOUS).
export async function setBoardSetting(site, name, value) {
  const key = String(name).replace(/-/g, '_');
  if (AUTONOMOUS_KEYS.includes(key)) fail(`${name} is an Autonomous switch, which only the owner changes, in Board settings' Overrides or Hub settings' Autonomous`);
  const names = ['pull_issues', 'pull_issues_since', 'linear_mirror', 'skip_draft', 'prs', 'github_login', 'tickets', 'release_status', 'build_target'];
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
    const { file, settings, changed } = await saveBoardSettings(site, { build_target: value === 'default' ? null : value });
    return { file, lines: [`build-target ${settings.build_target || 'default'}`, ...(changed.includes('build_target') ? [MAIN_BUILD_STARTED] : [])] };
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
// as Board Settings' toggle would (server.mjs POST /api/settings): a settings event, but none for SILENT_DEFAULTS. A board whose value didn't move hears
// nothing. from, for pull_issues turned on from off, is the owner's answer to the backlog ask: now marks each board that
// takes it to pull only issues opened from now (board.json pull_issues_since), all drops the mark. The change is one line
// in the hub's audit, which names the boards that take it and from, so the marks get none of their own.
// → one `/<route>: <key> <value>` line per board that takes it, saying so when its events couldn't be added.
// Throws setBoardDefault's {status: 400} for another key or value.
// The Board defaults no session acts on, so a change wakes none: pull_issues and linear_mirror, which the hub's polls
// act on.
export const SILENT_DEFAULTS = ['pull_issues', 'linear_mirror'];
const valueWord = (v) => (typeof v === 'boolean' ? (v ? 'on' : 'off') : v);
/** @param {string} key @param {any} value @param {{from?: string, now?: Date}} [options] */
export async function saveBoardDefault(key, value, { from, now = new Date() } = {}) {
  if (from !== undefined && (key !== 'pull_issues' || !['now', 'all'].includes(from))) throw Object.assign(new Error('from goes with pull-issues, as now or all'), { status: 400 });
  const before = readBoardDefaults();
  const taking = [];
  for (const board of listBoards()) if (!(key in overridesOf(await readBoardJSON(board.dir)))) taking.push(board);
  const saved = await setBoardDefault(key, value, undefined, { boards: taking.map((b) => `/${b.route}`), ...(from === undefined ? {} : { from }) });
  const turnedOn = key === 'pull_issues' && before.pull_issues === 'off' && saved !== 'off' && from !== undefined;
  const lines = [];
  for (const board of taking) {
    const line = `/${board.route}: ${key.replace(/_/g, '-')} ${valueWord(saved)}${turnedOn ? (from === 'now' ? ', new issues from now' : ', every open issue') : ''}`;
    try {
      if (turnedOn) await writeBoardJSON(board.dir, () => ({ set: { pull_issues_since: from === 'now' ? now.toISOString() : undefined } }), { audited: false });
      if (before[key] !== saved && !SILENT_DEFAULTS.includes(key)) await appendEvent(board, 'settings', { [key]: saved });
      lines.push(line);
    } catch (e) { lines.push(`${line}, but its session wasn't told (${e.message})`); }
  }
  return lines;
}

export const settingsLines = (settings) => Object.entries(settings).map(([k, v]) => `setting ${k.replace(/_/g, '-')} ${k === 'tickets' ? JSON.stringify(v ?? { source: 'none' }) : k === 'github_login' ? v : k === 'build_target' ? v || 'default' : BOARD_DEFAULT_CHOICES[k] ? v : v ? 'on' : 'off'}`);

// change(list) → {rules, rule, dropped?} from hub/rules.mjs; → {file, lines} naming the rule's id, then who is no longer
// told it.
async function changeRules(site, hub, change) {
  const r = hub ? ruleCall(() => change(readHubRules())) : await writeBoardRules(site, change);
  if (hub) { try { await writeHubRules(r.rules); } catch (e) { if (e instanceof RuleError) fail(e.message); throw e; } }
  await savedSettings(hub ? hubTimes() : boardTimes(site), [entryName(hub ? '/_hub/settings/rules' : PAGE_NAMES.rules, r.rule.id)]);
  return { file: hub ? hubSettingsFile() : r.file, lines: [`id ${r.rule.id}`, ...(r.dropped?.length ? [`no longer told: ${r.dropped.join(', ')}`] : [])] };
}

// An id given without --hub that names a hub rule, or the reverse, says which flag it needed.
async function checkRuleId(site, id, hub) {
  const ids = (list) => list.map((r) => r.id);
  if (!hub) needSite(site);
  const [mine, other] = hub ? [ids(readHubRules()), site ? ids(await readBoardRules(site)) : []] : [ids(await readBoardRules(site)), ids(readHubRules())];
  if (mine.includes(id)) return;
  fail(`no ${hub ? 'hub' : 'board'} rule "${id}"${other.includes(id) ? `; it is a ${hub ? 'board' : 'hub'} rule, so ${hub ? 'drop' : 'pass'} --hub` : ''}`);
}

// The hub rules, then this board's with --site: one `<hub|board> <id> <owner|claude> <audience> <text>` line each,
// the audience everyone or its names with commas.
export async function listRules(site) {
  const line = (scope) => (r) => `${scope} ${r.id} ${r.by === 'claude' ? 'claude' : 'owner'} ${audienceWord(r)} ${r.text}`;
  return { lines: [...readHubRules().map(line('hub')), ...(site ? (await readBoardRules(site)).map(line('board')) : [])] };
}

// --for's value as a rule's audience list, undefined when it isn't given.
const givenFor = (value) => (value === undefined ? undefined : value === 'everyone' ? [] : value.split(','));

/** @param {string | undefined} site @param {{ text: string, hub?: boolean, by?: string, for?: string }} change */
export function addRuleTo(site, { text, hub = false, by, for: to }) {
  if (!hub) needSite(site);
  return changeRules(site, hub, (list) => addRule(list, { text, by, for: givenFor(to) }));
}

/** @param {string | undefined} site @param {string} id @param {{ text?: string, hub?: boolean, for?: string }} change */
export async function editRuleIn(site, id, { text, hub = false, for: to }) {
  if (text === undefined && to === undefined) fail('rules edit takes --text, --for or both');
  await checkRuleId(site, id, hub);
  return changeRules(site, hub, (list) => editRule(list, id, { text, for: givenFor(to) }));
}

export async function removeRuleFrom(site, id, { hub = false }) {
  await checkRuleId(site, id, hub);
  return changeRules(site, hub, (list) => removeRule(list, id));
}

// Board Settings' save (server.mjs POST /api/rules). → {file, rules, changed, changes: the orchestrator's, or null}
export const saveBoardRules = (site, incoming, base) => writeBoardRules(site, (list) => applyRules(list, incoming, base));

export const boardRepoOf = (site, itemFile) => (site && listBoards().find((b) => samePath(b.dir, site))?.github) || itemFile.repo;

export const boardTarget = (site) => listBoards().find((b) => samePath(b.dir, site)) ?? { dir: site };
