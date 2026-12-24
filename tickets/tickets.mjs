// docs/adr/2026-11-19-1700-one-ticket-layer-arbitrates-every-ticket-action.md
// [One tickets module owns every Linear and GitHub issue read and write](../docs/adr/2026-12-07-1852-one-tickets-module-owns-every-linear-and-github-issue-read-and-write.md)
// The ticket layer: a board's ticket source, its ids, and every ticket action (link or create, move, the hub's PR
// poll) through one provider per source behind one assignee policy. Its folder, tickets/, holds the rest of the ticket
// code (linear.mjs, issue-pull.mjs, linear-comments.mjs); nothing outside it reaches GitHub or Linear for a ticket.
import { runRepo, validateGithub } from '../hub/repos.mjs';
import { signed } from '../hub/pr-report.mjs';
import { noteOurs } from '../hub/our-posts.mjs';
import { savedClient } from './linear.mjs';
import { ticketRef } from '../shared/refs.mjs';
import { failureError, ghFailure } from '../shared/failure.mjs';

const refuse = (message) => { throw Object.assign(new Error(message), { status: 400 }); };
// A board's ticket source: GitHub issues, Linear, or none, which returns null; with none every card is a task
// (docs/adr/2026-11-09-1500-a-task-is-a-card-with-no-ticket-keyed-t-n.md). The retired Internal source is refused.
export function ticketSource(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) refuse('Tickets must name a source.');
  const allowed = { none: ['source'], github: ['source', 'account'], linear: ['source', 'workspace', 'team', 'project'] };
  if (!Object.hasOwn(allowed, value.source)) refuse('Ticket source must be none, github or linear.');
  if (Object.keys(value).some((k) => !allowed[value.source].includes(k))) refuse('Unknown ticket source field.');
  if (value.source === 'none') return null;
  if (value.source === 'github') {
    if (value.account === undefined || value.account === '') return { source: 'github' };
    if (typeof value.account !== 'string' || !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(value.account)) refuse('The gh account must be a GitHub login.');
    return { source: 'github', account: value.account };
  }
  if (typeof value.workspace !== 'string' || !/^[a-z\d][a-z\d-]*$/i.test(value.workspace)) refuse('Linear needs a workspace.');
  if (typeof value.team !== 'string' || !/^[A-Z][A-Z0-9]*$/.test(value.team)) refuse('Linear needs an uppercase team key.');
  if (typeof value.project !== 'string' || !value.project.trim()) refuse('Linear needs a project.');
  return { source: 'linear', workspace: value.workspace, team: value.team, project: value.project.trim() };
}

const numberOf = (match) => {
  const n = match ? Number(match[1]) : null;
  return Number.isSafeInteger(n) ? n : null;
};
const issueNumber = (id) => numberOf(/^(?:#|GH-)?([1-9]\d*)$/.exec(String(id ?? '')));
const keyOf = (source) => (source.source === 'linear' ? source.team : null);

// The number of a stored ticket id that belongs to the source (#n or TEAM-n), else null: an id from
// another source is never relabelled as this one's.
export function ticketIn(source, id) {
  if (!source) return null;
  const key = keyOf(source);
  const s = String(id ?? '');
  if (!key) return numberOf(/^#([1-9]\d*)$/.exec(s));
  return s.startsWith(`${key}-`) ? numberOf(/^([1-9]\d*)$/.exec(s.slice(key.length + 1))) : null;
}

// The ticket a card id or --ticket value names in the source's own forms (#n or GH-<n> on GitHub, TEAM-n on Linear),
// as it is stored, else null: a board with no source names none.
export function ticketNamed(source, id) {
  if (!source) return null;
  if (source.source === 'linear') return ticketIn(source, id) ? String(id) : null;
  const n = issueNumber(id);
  return n && /^(?:#|GH-)/.test(String(id)) ? `#${n}` : null;
}

export function ticketBadge(source, id, { repo } = {}) {
  const n = ticketIn(source, id);
  if (!n) return null;
  if (source.source === 'github') return repo ? { id: `#${n}`, url: `https://github.com/${repo}/issues/${n}`, source: 'github' } : null;
  const ref = `${source.team}-${n}`;
  return { id: ref, url: `https://linear.app/${source.workspace}/issue/${ref}`, source: 'linear' };
}

// What a ticket line (board/hub-lines.mjs ticket-*) is written from: the ticket as its ref, the source it is in and the
// url of its issue; a GitHub board with no repo has neither ref nor url, so its line names the ticket as stored.
export const ticketInputs = (source, ticket, repo) => ({ ticket: ticketRef(ticket, repo) ?? ticket, source: source.source, url: ticketBadge(source, ticket, { repo })?.url ?? null });

// A card's ticket as its branch names it (board/worktree.mjs boardBranch): the issue's number, or TEAM-n; else null.
export function ticketSlug(source, id) {
  const n = ticketIn(source, id);
  if (!n) return null;
  return keyOf(source) ? `${keyOf(source)}-${n}` : String(n);
}

// A GitHub source's issue calls run as its account, with GH_TOKEN from gh's own store, read each time because the
// token can be rotated underneath. Without an account they run as gh's active account
// (docs/adr/2026-11-02-1611-the-hub-board-files-its-cards-as-github-issues.md). → a runner for gh
async function issueRunner(source, run) {
  if (!source.account) return run;
  const token = await run('gh', ['auth', 'token', '-u', source.account]);
  if (token.status !== 0 || !token.stdout?.trim()) refuse(`gh has no ${source.account} account; run gh auth login`);
  const as = { ...process.env, GH_TOKEN: token.stdout.trim() };
  return (command, argv) => run(command, argv, { env: as, account: source.account });
}

// The ticket providers, one per source. open(source, ctx) → the source's calls, or null when it can't be reached
// (unreached says why, to a link and to a move):
// - link(id) → the stored id of an existing ticket; create({title, body, parent, place}) → the stored id of a new one,
//   assigned to the owner, part of the ticket parent when one is given: a GitHub issue whose body opens "Part of #n.",
//   a Linear sub-issue; on Linear it starts in place, backlog or todo, when one is given;
// - words(id) → {title, body, url} of the ticket;
// - read(id) → {open, assignee: 'mine', 'none' or 'other'}, plus what move needs;
// - assign(id) to the owner;
// - comment(id, body) posts a comment, which every comment listener passes over: GitHub's by its marker, Linear's by
//   the id its client notes (hub/our-posts.mjs);
// - move(id, issue, target) → {state} it moved to, {} for a close with no state name, or null when the ticket is
//   there or past it, or the source has no state for target. A wontdo target closes the ticket as not planned (GitHub)
//   or moves it to a canceled state (Linear);
// - reopen(id, issue) opens a closed ticket → {state} it moved to (Linear), else {}.
// An assign, move or reopen is noted as ours (hub/our-posts.mjs) by the event it made on the ticket.
// targets: the targets the source has a state for. followsPRs: the hub's PR poll moves its tickets (followPRs).
const PROVIDERS = {
  github: {
    targets: ['done', 'wontdo'],
    followsPRs: false,
    unreached: { link: 'Repo must be owner/name on GitHub.', move: 'the board has no GitHub repo' },
    async open(source, { repo, run = runRepo }) {
      if (!repo) return null;
      validateGithub(repo);
      const gh = await issueRunner(source, run);
      const call = async (argv) => {
        const out = await gh('gh', argv);
        if (out.status === 0) return out.stdout;
        const { reason, whole } = ghFailure(out);
        throw failureError(reason, whole);
      };
      const inRepo = (url, n) => {
        const match = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/issues\/([1-9]\d*)$/.exec(url || '');
        if (!match || match[1].toLowerCase() !== repo.toLowerCase() || (n && Number(match[2]) !== n) || !issueNumber(match[2])) refuse('Ticket must be an issue in the board’s repo.');
        return `#${match[2]}`;
      };
      const graphql = async (query) => JSON.parse(await call(['api', 'graphql', '-f', `query=${query}`])).data;
      const [owner, name] = repo.split('/').map((part) => JSON.stringify(part));
      // Makes one edit of an issue through mutation(issue's node id, viewer's node id, fields), whose reply brings fields as
      // issue, and notes the timeline event of type it made as ours: the issue's newest of that type once it isn't the one
      // from before the edit, read from the reply, or once more when that doesn't show it. An edit that changed nothing
      // makes no event and notes none; the edit itself stands whatever the second read does.
      const edit = async (id, type, mutation) => {
        const fields = `id timelineItems(last: 1, itemTypes: [${type}]) { nodes { ... on Node { id } } }`;
        const read = () => graphql(`query { viewer { id } repository(owner: ${owner}, name: ${name}) { issue(number: ${id.slice(1)}) { ${fields} } } }`);
        const newest = (issue) => issue?.timelineItems.nodes[0]?.id;
        const { viewer, repository: { issue } } = await read();
        const made = (after) => (newest(after) === newest(issue) ? undefined : newest(after));
        const reply = await graphql(`mutation { edit: ${mutation(JSON.stringify(issue.id), JSON.stringify(viewer.id), fields)} }`);
        const event = made(reply.edit.issue) ?? made((await read().catch(() => null))?.repository.issue);
        if (event) await noteOurs('github', event);
      };
      const close = (id, reason) => edit(id, 'CLOSED_EVENT', (issue, me, fields) => `closeIssue(input: {issueId: ${issue}, stateReason: ${reason}}) { issue { ${fields} } }`);
      return {
        async link(id) {
          const n = issueNumber(id) || refuse('GitHub ticket must be an issue number such as #41.');
          const out = await call(['issue', 'view', String(n), '--repo', repo, '--json', 'number,url']);
          let issue;
          try { issue = JSON.parse(out); } catch { refuse('GitHub returned an invalid issue.'); }
          if (issue.number !== n) refuse('GitHub returned a different issue.');
          return inRepo(issue.url, n);
        },
        create: async ({ title, body, parent }) => inRepo((await call(['issue', 'create', '--repo', repo, '--title', title, '--body', signed(parent ? `Part of ${parent}.\n\n${body}` : body), '--assignee', '@me'])).trim()),
        words: async (id) => JSON.parse(await call(['issue', 'view', id.slice(1), '--repo', repo, '--json', 'title,body,url'])),
        async read(id) {
          const issue = JSON.parse(await call(['issue', 'view', id.slice(1), '--repo', repo, '--json', 'state,assignees']));
          const open = issue.state === 'OPEN';
          const assignees = issue.assignees || [];
          if (!assignees.length) return { open, assignee: 'none' };
          const login = (await call(['api', 'user', '--jq', '.login'])).trim().toLowerCase();
          return { open, assignee: assignees.some((a) => a.login?.toLowerCase() === login) ? 'mine' : 'other' };
        },
        assign: (id) => edit(id, 'ASSIGNED_EVENT', (issue, me, fields) => `addAssigneesToAssignable(input: {assignableId: ${issue}, assigneeIds: [${me}]}) { issue: assignable { ... on Issue { ${fields} } } }`),
        comment: (id, body) => call(['issue', 'comment', id.slice(1), '--repo', repo, '--body', signed(body)]),
        async move(id, issue, target) {
          if (target === 'wontdo') {
            await close(id, 'NOT_PLANNED');
            return { notPlanned: true };
          }
          if (target !== 'done') return null;
          await close(id, 'COMPLETED');
          return {};
        },
        async reopen(id) {
          await edit(id, 'REOPENED_EVENT', (issue, me, fields) => `reopenIssue(input: {issueId: ${issue}}) { issue { ${fields} } }`);
          return {};
        },
      };
    },
  },
  linear: {
    targets: ['todo', 'started', 'review', 'done', 'wontdo'],
    followsPRs: true,
    unreached: { link: 'Hub has no Linear key, so this board can’t create Linear tickets; add it in Hub › Integrations › Linear, or pick another ticket source.', move: 'Hub has no Linear key' },
    open(source, { linearFetch }) {
      const linear = savedClient({ fetch: linearFetch });
      if (!linear) return null;
      const me = linear.saved.viewer?.id;
      const refused = async (fn) => { try { return await fn(); } catch (e) { refuse(e.message); } };
      return {
        async link(id) {
          if (!ticketIn(source, id)) refuse(`Ticket must match ${source.team}-<number>.`);
          const issue = (await refused(() => linear.issue(id))) || refuse(`Linear has no issue ${id}.`);
          if (issue.team !== source.team) refuse(`${id} is in Linear's ${issue.team} team, not ${source.team}.`);
          return issue.identifier;
        },
        create: async ({ title, body, parent, place }) => (await refused(() => linear.createIssue({ team: source.team, project: source.project, title, description: body, assignee: me, parent, place }))).identifier,
        words: (id) => linear.issueWords(id),
        async read(id) {
          const issue = await linear.issue(id);
          if (!issue) throw new Error('Linear has no such issue');
          return { ...issue, open: !['completed', 'canceled'].includes(issue.state.type), assignee: !issue.assignee ? 'none' : issue.assignee === me ? 'mine' : 'other' };
        },
        assign: (id) => linear.assignIssue(id, me),
        comment: (id, body) => linear.commentIssue(id, body),
        async move(id, issue, target) {
          const state = await linear.moveIssue(issue, target);
          return state ? { state } : null;
        },
        reopen: async (id, issue, to) => ({ state: await linear.reopenIssue(issue, to) }),
        async restart(issue) {
          const state = await linear.restartIssue(issue);
          return state ? { state } : null;
        },
      };
    },
  },
};

// → {ticket, created}: links ticket, or makes one when it is undefined, assigned to the owner (board/cards.mjs keeps created
// as ticket_created, which moveTicket counts as the owner's), part of the ticket parent when one is given, and starting in
// place, the task's own (board/lane-of.mjs ticketPlace), where the source has such states. A source
// that can't be reached is refused, so a card never goes with a ticket it couldn't make
// (docs/adr/2026-11-04-0227-every-new-card-gets-a-ticket-in-the-boards-current-source.md).
export async function resolveTicket(source, { ticket, title, body = '', repo, parent = undefined, place = undefined }, { run, linearFetch } = {}) {
  const provider = PROVIDERS[source.source];
  const calls = (await provider.open(source, { repo, run, linearFetch })) || refuse(provider.unreached.link);
  if (ticket === undefined) return { ticket: await calls.create({ title, body, parent, place }), created: true };
  return { ticket: await calls.link(ticket), created: false };
}

// Files a new ticket in the source's project or repo, assigned to the owner, for a board other than the one filing it.
// → {ticket, ref, url}: the stored id, its ref (owner/repo#n on GitHub, TEAM-n on Linear in full) and its issue's url.
export async function fileTicket(source, { title, body = '', repo }, ctx) {
  const { ticket } = await resolveTicket(source, { title, body, repo }, ctx);
  return { ticket, ref: ticketRef(ticket, repo), url: ticketBadge(source, ticket, { repo }).url };
}

// → {title, body, url} of a ticket already linked, its body's line ends as \n.
export async function ticketWords(source, ticket, { repo }, { run, linearFetch } = {}) {
  const provider = PROVIDERS[source.source];
  const calls = (await provider.open(source, { repo, run, linearFetch })) || refuse(provider.unreached.link);
  const { title, body, url } = await calls.words(ticket);
  return { title, body: body.replace(/\r\n/g, '\n'), url };
}

// The id of a card named from its ticket: the ticket, or GH-<n> for issue #n, since a card id names files and branches.
export const cardIdOf = (ticket) => (ticket.startsWith('#') ? `GH-${ticket.slice(1)}` : ticket);

// The ticket a card's move asks for: a close → done, a build's start → started, a handover (a PR, a push, a verified
// merge-ready build) → review.
export function ticketTarget({ start, done, handover, wontdo }) {
  if (done) return wontdo ? 'wontdo' : 'done';
  if (start) return 'started';
  if (handover) return 'review';
  return null;
}

// The red line of a ticket action that failed, for why: an Error, or words of our own.
const ticketFailed = (inputs, why) => ({ kind: 'ticket-failed', inputs: { ...inputs, why: why.message ?? why, whole: why.whole } });

const TARGET_WORDS = { todo: 'Todo', started: 'In Progress', review: 'In Review', done: 'Done' };

// docs/adr/2026-11-19-1430-a-ticket-moves-when-it-is-yours-and-says-so-in-its-thread.md
// Moves a card's ticket toward target, one way. → {kind, inputs} of the status line (board/hub-lines.mjs ticket-*) the move
// writes in the card's thread, or null when there is nothing to say. Never throws.
export async function moveTicket(source, item, target, ctx = {}) {
  if (!source || !target || !item.ticket || !ticketIn(source, item.ticket)) return null;
  const provider = PROVIDERS[source.source];
  // A pulled task's won't-do is the owner's call on an issue they chose to pull, whoever it is assigned to.
  const created = Boolean(item.ticket_created) || target === 'wontdo';
  if (!acts(provider, created, target)) return null;
  const failed = (why) => ticketFailed({ ...ticketInputs(source, item.ticket, ctx.repo), ...(target === 'done' ? {} : { to: TARGET_WORDS[target] }) }, why);
  try {
    const calls = await provider.open(source, ctx);
    return calls ? await arbitrate(provider, calls, item.ticket, ticketInputs(source, item.ticket, ctx.repo), created, target) : failed(provider.unreached.move);
  } catch (e) { return failed(e); }
}

// Whether moveTicket to done would close item's ticket now, by arbitrate's policy: it is open, and the owner's. → null
// when the source can't say. Moves nothing. Never throws.
export async function doneCloses(source, item, ctx = {}) {
  if (!source || !item.ticket || !ticketIn(source, item.ticket)) return false;
  try {
    const calls = await PROVIDERS[source.source].open(source, ctx);
    if (!calls) return null;
    const issue = await calls.read(item.ticket);
    return issue.open && (Boolean(item.ticket_created) || issue.assignee === 'mine');
  } catch { return null; }
}

// [A Reopen reopens the card's ticket](../docs/adr/2026-12-16-1631-a-reopen-reopens-the-cards-ticket.md)
// Reopens a card's closed ticket, for a reopen of its card. A ticket someone else holds is left, unless
// kickflip made it or the card was pulled from it. ctx.working, a reopen whose work starts, takes it to the started
// state, one already open and in review too. → {kind, inputs} of the status line (ticket-reopened, ticket-moved,
// ticket-left or ticket-failed), or null when the card has no ticket in the source or nothing moves. Never throws.
export async function reopenTicket(source, item, ctx = {}) {
  if (!source || !item.ticket || !ticketIn(source, item.ticket)) return null;
  const provider = PROVIDERS[source.source];
  const line = ticketInputs(source, item.ticket, ctx.repo);
  const failed = (why) => ticketFailed({ ...line, reopen: true }, why);
  try {
    const calls = await provider.open(source, ctx);
    if (!calls) return failed(provider.unreached.move);
    const issue = await calls.read(item.ticket);
    const restarts = issue.open && ctx.working && Boolean(calls.restart);
    if (issue.open && !restarts) return null;
    if (!item.ticket_created && !item.ticket_pulled && issue.assignee === 'other') return { kind: 'ticket-left', inputs: line };
    if (restarts) {
      const moved = await calls.restart(issue);
      return moved ? { kind: 'ticket-moved', inputs: { ...line, ...moved, assigned: false } } : null;
    }
    return { kind: 'ticket-reopened', inputs: { ...line, ...await calls.reopen(item.ticket, issue, ctx.working ? 'restart' : 'reopen') } };
  } catch (e) { return failed(e); }
}

// A card's PR, or its commit landed on main, is announced once on its ticket, whoever the ticket is assigned to: a
// comment of one line, "<lead>: [<title>](<url>)" (docs/adr/2026-11-19-1600-a-tasks-pr-is-commented-on-its-ticket.md).
// → {kind, inputs} of the status line (board/hub-lines.mjs ticket-commented or ticket-failed), or null when the card
// has no ticket in the source. Never throws.
export async function commentTicket(source, item, { lead, title, url }, { repo = undefined, run = runRepo, linearFetch = undefined } = {}) {
  const ticket = item.ticket;
  if (!source || !ticket || !ticketIn(source, ticket)) return null;
  const provider = PROVIDERS[source.source];
  try {
    const calls = await provider.open(source, { repo, run, linearFetch });
    if (!calls) throw new Error(provider.unreached.move);
    await calls.comment(ticket, `${lead}: [${title}](${url})`);
    return { kind: 'ticket-commented', inputs: ticketInputs(source, ticket, repo) };
  } catch (e) { return ticketFailed({ ...ticketInputs(source, ticket, repo), comment: true }, e); }
}

// The one assignee policy, for a card's move and the hub's PR poll alike: a ticket moves only when it is the owner's,
// one kickflip created (assigned to the owner at creation) or one assigned to the owner (the Linear key's viewer, or
// gh's user). A build's start makes an unassigned ticket the owner's first, and a move to todo, which claims no work,
// takes one as it is; at review or done an unassigned one stays as it is, with no line. A move
// never reopens a closed ticket; only reopenTicket does. A source with no state for the target
// (a GitHub issue has no In Progress or In Review) only assigns, on start, so acts says whether it needs reading at all.
// ticket is the stored id, line the inputs its line is written from (ticketInputs). → moveTicket's status line, or null
const acts = (provider, created, target) => provider.targets.includes(target) || (target === 'started' && !created);
async function arbitrate(provider, calls, ticket, line, created, target) {
  const moves = provider.targets.includes(target);
  const issue = await calls.read(ticket);
  if (!issue.open) return null;
  if (!created && issue.assignee === 'other') return { kind: 'ticket-left', inputs: line };
  const unassigned = !created && issue.assignee === 'none';
  if (unassigned && !['todo', 'started'].includes(target)) return null;
  const assign = unassigned && target === 'started';
  if (assign) await calls.assign(ticket);
  const moved = moves ? await calls.move(ticket, issue, target) : null;
  if (!moved) return assign ? { kind: 'ticket-assigned', inputs: line } : null;
  if (target === 'done' || target === 'wontdo') return { kind: 'ticket-closed', inputs: { ...line, ...moved } };
  return { kind: 'ticket-moved', inputs: { ...line, ...moved, assigned: assign } };
}

const POLL_REASONS = { done: 'Every task on it has merged.', review: 'Every task on it has merged or has a PR ready for review.', started: 'A task on it has a PR.' };

// docs/adr/2026-11-02-0023-the-hubs-poll-moves-the-owners-linear-tickets.md
// The hub's PR poll (hub/github.mjs checkGitHub) moves the tickets of each source whose tickets follow PRs, through
// arbitrate's policy. cards: [{source, item, key, card, thread, scoped, failed, merged, ready, hasPR}], one per card on
// each board showing it, key naming the card once across those boards, card naming it in a move's record, thread
// {site, key} its thread on that board, and the rest its PRs as the poll read them: scoped when any was read, failed
// when any wasn't. A ticket is weighed across every card carrying it, its board's ticket,
// and skipped unless one of its cards' PRs was read and none failed: a PR starts it, every card merged or ready for
// review puts it in review, every card merged closes it. A source the hub can't reach moves none. Each move and failure
// is a record on the thread of every card carrying the ticket
// (docs/adr/2026-12-07-1758-a-call-that-names-a-task-is-a-record-on-its-thread.md).
// → {moved: [{id, state}], failed: [message]}
export async function followPRs(cards, ctx = {}) {
  // board/cards.mjs imports this module, so its writer is read once this runs, not as the modules load.
  const { appendRecord } = await import('../board/cards.mjs');
  const result = { moved: [], failed: [] };
  const tickets = new Map();
  for (const { source, item, key, card, thread, ...carrying } of cards) {
    const ids = ticketIn(source, item.ticket) ? [[item.ticket, source]] : [];
    for (const [id, from] of ids) {
      if (!PROVIDERS[from.source].followsPRs) continue;
      if (!tickets.has(id)) tickets.set(id, { source: from, items: new Map(), created: false, cards: [], threads: [] });
      const ticket = tickets.get(id);
      ticket.items.set(key, { ...carrying, failed: carrying.failed || ticket.items.get(key)?.failed });
      ticket.created ||= item.ticket === id && Boolean(item.ticket_created);
      ticket.cards.push(card);
      ticket.threads.push(thread);
    }
  }
  const opened = new Map();
  for (const [id, ticket] of tickets) {
    const items = [...ticket.items.values()];
    if (!items.some((item) => item.scoped) || items.some((item) => item.failed)) continue;
    const target = items.every((item) => item.merged) ? 'done'
      : items.every((item) => item.merged || item.ready) ? 'review'
      : items.some((item) => item.hasPR) ? 'started' : null;
    if (!target) continue;
    const provider = PROVIDERS[ticket.source.source];
    const reason = POLL_REASONS[target];
    let outcome;
    try {
      if (!opened.has(provider)) opened.set(provider, await provider.open(ticket.source, ctx));
      const calls = opened.get(provider);
      if (!calls) continue;
      const line = await arbitrate(provider, calls, id, ticketInputs(ticket.source, id, ctx.repo), ticket.created, target);
      if (!line?.inputs.state) continue;
      result.moved.push({ id, state: line.inputs.state });
      outcome = { result: `moved to ${line.inputs.state}`, reason };
    } catch (e) {
      outcome = { result: 'failed', reason: `${reason} ${e.message}` };
      result.failed.push(`ticket ${id}: ${e.message}`);
    }
    for (const t of ticket.threads) await appendRecord(t.site, t.key, { call: 'linear-move', ...outcome, inputs: { ticket: id, target, cards: ticket.cards, items } });
  }
  return result;
}
