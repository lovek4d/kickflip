// Linear through the owner's personal API key (docs/adr/2026-11-01-1436-kickflip-reaches-linear-with-a-key-on-the-mac.md).
// The key lives in secrets.json's `linear` (hub/secrets.mjs): {key, workspace, url_key, viewer, saved_at}, plus
// refused_at once Linear refused it (docs/adr/2026-11-02-1712-a-board-picks-linear-only-while-hubs-key-works.md). Only
// linearStatus's {set, refused, workspace, url_key} ever leaves this module for a page.
// Every request goes to KICKFLIP_LINEAR_URL when it is set, else Linear's GraphQL API, through the fetch passed in.
import { aToZ } from '../shared/a-to-z.mjs';
import { readSecret, writeSecret } from '../hub/secrets.mjs';
import { isOurs, noteOurs } from '../hub/our-posts.mjs';

export class LinearError extends Error {
  constructor(message, status = 502) { super(message); this.status = status; }
}

// A Linear id is a UUID; a board's stored project is one, or a name as settings set tickets stores it.
const PROJECT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// A project by id or name, and a ticket TEAM-n by its team and number, as an issue filter takes them.
const projectFilter = (p) => (PROJECT_ID.test(p) ? { id: { eq: p } } : { name: { eqIgnoreCase: p } });
const ticketFilter = (id) => ({ team: { key: { eq: id.split('-')[0] } }, number: { eq: Number(id.split('-')[1]) } });
const endpoint = () => process.env.KICKFLIP_LINEAR_URL || 'https://api.linear.app/graphql';
// ticketNews's page sizes: issues a page, history entries a page, and issues whose further history one query reads.
// About 7 points an entry, so an issues page is under 4,000 of Linear's 10,000 and a history round under 1,500.
export const NEWS_ISSUES = 50;
export const NEWS_HISTORY = 10;
export const NEWS_HISTORY_READS = 20;
// issueStates's issues a query.
const ISSUES_READ = 100;
// [Linear's relations and a board's match, both ways](../docs/adr/2026-12-31-2210-linears-relations-and-a-boards-match-both-ways.md)
// An issue's relations as a query reads them, count of them each way. About 2.3 points a relation, so 100 open issues
// with OPEN_RELATIONS each way cost some 3,200 of Linear's 10,000, and RELATIONS_READ issues with ISSUE_RELATIONS some 9,400.
const OPEN_RELATIONS = 5;
const ISSUE_RELATIONS = 50;
const RELATIONS_READ = 40;
const relationFields = (count) => `parent { identifier } relations(first: ${count}) { nodes { id type relatedIssue { identifier } } pageInfo { hasNextPage } } inverseRelations(first: ${count}) { nodes { id type issue { identifier } } pageInfo { hasNextPage } }`;
// The relation types kickflip has a use for: Linear's similar is its own suggestion.
const RELATION_TYPES = ['related', 'blocks', 'duplicate'];
// The relations of an issue relationFields read, its state's type with them: {open, parent: its identifier or null,
// relations: [{id, kind, from, to}], from the one that blocks or is the duplicate of to, whole: whether these are all it
// has}. Linear moves an issue marked a duplicate to a state of that type.
function relationsOf({ identifier, state, parent, relations, inverseRelations }) {
  const all = [...relations.nodes.map((r) => ({ id: r.id, kind: r.type, from: identifier, to: r.relatedIssue.identifier })),
    ...inverseRelations.nodes.map((r) => ({ id: r.id, kind: r.type, from: r.issue.identifier, to: identifier }))];
  return {
    open: !['completed', 'canceled', 'duplicate'].includes(state.type), parent: parent?.identifier ?? null,
    relations: all.filter((r) => RELATION_TYPES.includes(r.kind)), whole: !relations.pageInfo.hasNextPage && !inverseRelations.pageInfo.hasNextPage,
  };
}
const HISTORY_FIELDS = 'nodes { id createdAt actor { name } fromState { name } toState { id name } fromAssignee { name } toAssignee { id name } fromTitle toTitle } pageInfo { hasNextPage endCursor }';
// [One hub-wide record of our own posts](../docs/adr/2026-12-14-1406-one-hub-wide-record-of-our-own-posts.md): an edit of
// ours is noted as the history entry it made, the field it set and the id of the value it set. Linear groups nearby edits
// into one entry, so one the owner changes again, or whose title they change, is theirs in that field.
const editKey = (entry, field, value) => `${entry}:${field}:${value}`;
const EDIT_HISTORY = 'history(first: 10) { nodes { id toState { id } toAssignee { id } } }';

export function readLinearKey(home) {
  const saved = readSecret('linear', home);
  return typeof saved?.key === 'string' && saved.key ? saved : null;
}

export function linearStatus(home) {
  const saved = readLinearKey(home);
  if (!saved) return { set: false };
  return { set: true, ...(saved.refused_at ? { refused: true } : {}), ...(saved.workspace ? { workspace: saved.workspace, url_key: saved.url_key } : {}) };
}

// A board picks Linear for its tickets only while Hub's key is saved and Linear hasn't refused it
// (docs/adr/2026-11-04-0227-every-new-card-gets-a-ticket-in-the-boards-current-source.md).
export const linearWorks = (home) => { const status = linearStatus(home); return status.set && !status.refused; };
export const LINEAR_NEEDS_KEY = 'Linear needs Hub’s Linear key; add it in Hub › Integrations › Linear first, or pick GitHub issues or None.';

// Personal API keys go in the Authorization header as they are, with no Bearer prefix (Linear's API docs).
// checked(works) follows each answer: false when Linear refused the key, true when it answered with data.
export function linearClient(key, { fetch = globalThis.fetch, checked = () => {} } = {}) {
  async function call(query, variables = {}) {
    let r;
    try {
      r = await fetch(endpoint(), {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: key },
        body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(15_000),
      });
    } catch (e) { throw new LinearError(`Could not reach Linear: ${e.message}`); }
    const out = await r.json().catch(() => null);
    if (r.status === 401 || out?.errors?.some((e) => e.extensions?.type === 'authentication error')) {
      checked(false);
      throw new LinearError('Linear refused the key.', 400);
    }
    if (out?.errors?.length) {
      const e = out.errors[0];
      // Linear can answer a missing entity without the type, its message alone saying so: an exception to the rule that
      // no logic reads printed text
      // (docs/adr/2026-12-21-0140-a-commands-result-is-read-from-its-exit-code-and-json.md).
      const notFound = e.extensions?.type === 'not found' || /not found/i.test(e.message);
      // refused: Linear won't take this one however often it comes.
      throw Object.assign(new LinearError(`Linear: ${e.message}`), { notFound, refused: notFound || e.extensions?.userError === true });
    }
    if (!r.ok || !out?.data) throw new LinearError(`Linear answered ${r.status}.`);
    checked(true);
    return out.data;
  }

  const teamFields = 'id key name states { nodes { id name type position } } projects(first: 100) { nodes { id name } }';
  async function team(key) {
    const d = await call(`query($key: String!) { teams(filter: { key: { eq: $key } }) { nodes { ${teamFields} } } }`, { key });
    return d.teams.nodes[0] || (() => { throw new LinearError(`Linear has no team ${key}.`, 400); })();
  }
  const projectOf = (t, project) => t.projects.nodes.find((p) => p.id === project)
    || t.projects.nodes.find((p) => p.name.toLowerCase() === String(project).toLowerCase())
    || (() => { throw new LinearError(`Linear's ${t.key} team has no project ${project}.`, 400); })();

  const api = {
    async viewer() {
      const d = await call('query { viewer { id name } organization { name urlKey } }');
      return { viewer: { id: d.viewer.id, name: d.viewer.name }, workspace: d.organization.name, url_key: d.organization.urlKey };
    },
    // → [{id, key, name, projects: [{id, name}]}]: teams A–Z by key, each team's open projects (not completed or canceled) A–Z by name
    async teams() {
      // Linear refuses a query whose nested page sizes multiply past its complexity limit ("Query too complex"), so
      // each team's projects come in a query of their own.
      const d = await call('query { teams(first: 100) { nodes { id key name } } }');
      const teams = await Promise.all(d.teams.nodes.map(async (t) => {
        const p = await call('query($id: String!) { team(id: $id) { projects(first: 100) { nodes { id name status { type } } } } }', { id: t.id });
        const open = p.team.projects.nodes.filter((x) => !['completed', 'canceled'].includes(x.status?.type));
        return { id: t.id, key: t.key, name: t.name, projects: aToZ(open.map((x) => ({ id: x.id, name: x.name })), (x) => x.name) };
      }));
      return aToZ(teams, (t) => t.key);
    },
    async createProject(teamKey, name) {
      const t = await team(teamKey);
      const d = await call('mutation($input: ProjectCreateInput!) { projectCreate(input: $input) { success project { id name } } }', { input: { name, teamIds: [t.id] } });
      if (!d.projectCreate.success) throw new LinearError('Linear did not create the project.');
      return { ...d.projectCreate.project, team: t.key };
    },
    // project is the source's project, by id or name; assignee a user id the issue is assigned to; parent the TEAM-n it
    // is a sub-issue of; place where it starts, backlog or todo, else in the team's default state. The issue goes under
    // an id made here and noted as ours first, as a comment does (postComment).
    // → {identifier, url}
    async createIssue({ team: teamKey, project, title, description, assignee, parent, place = undefined }) {
      const t = await team(teamKey);
      const state = place && stateFor(t.states.nodes, place);
      const parentId = parent && (await call('query($id: String!) { issue(id: $id) { id } }', { id: parent })).issue.id;
      const id = crypto.randomUUID();
      const input = { id, teamId: t.id, projectId: projectOf(t, project).id, title, ...(description ? { description } : {}), ...(assignee ? { assigneeId: assignee } : {}), ...(parentId ? { parentId } : {}), ...(state ? { stateId: state.id } : {}) };
      await noteOurs('linear', id);
      const d = await call('mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { identifier url } } }', { input });
      if (!d.issueCreate.success) throw new LinearError('Linear did not create the issue.');
      return d.issueCreate.issue;
    },
    // The open issues (not completed or canceled) of the source's project, newest first, up to 100. project is by id or name.
    // → {issues: [{identifier, title, url, createdAt, state: its state's name, place: placeOf its state, assignee: id or null, creator: name or null, links: relationsOf it, when relations asks}], more: whether the project holds more}
    async openIssues({ team: teamKey, project }, { relations = false } = {}) {
      const p = projectOf(await team(teamKey), project);
      const d = await call(`query($team: String!, $project: ID!) { issues(first: 100, orderBy: createdAt, filter: { team: { key: { eq: $team } }, project: { id: { eq: $project } }, state: { type: { nin: ["completed", "canceled"] } } }) { nodes { identifier title url createdAt state { name type } assignee { id } creator { name } ${relations ? relationFields(OPEN_RELATIONS) : ''} } pageInfo { hasNextPage } } }`, { team: teamKey, project: p.id });
      return { issues: d.issues.nodes.map((i) => ({ identifier: i.identifier, title: i.title, url: i.url, createdAt: i.createdAt, state: i.state?.name ?? null, place: placeOf(i.state), assignee: i.assignee?.id ?? null, creator: i.creator?.name ?? null, ...(relations ? { links: relationsOf(i) } : {}) })), more: d.issues.pageInfo.hasNextPage };
    },
    // The relations of tickets (TEAM-n), in any state or project, RELATIONS_READ a query. → a Map of identifier →
    // relationsOf it, without one Linear no longer has
    async issueRelations(tickets) {
      const found = new Map();
      for (let k = 0; k < tickets.length; k += RELATIONS_READ) {
        const asked = tickets.slice(k, k + RELATIONS_READ);
        const { issues } = await call(`query($filter: IssueFilter!, $count: Int!) { issues(first: $count, filter: $filter) { nodes { identifier state { type } ${relationFields(ISSUE_RELATIONS)} } } }`, { filter: { or: asked.map(ticketFilter) }, count: asked.length });
        for (const i of issues.nodes) found.set(i.identifier, relationsOf(i));
      }
      return found;
    },
    // Links two issues, from and to (TEAM-n), by kind: related, or blocks, from the blocker. A new relation takes the place
    // of one between the two that it conflicts with, and one that is there already stays (Linear's schema).
    async relateIssues({ kind, from, to }) {
      const d = await call('mutation($input: IssueRelationCreateInput!) { issueRelationCreate(input: $input) { success } }', { input: { issueId: from, relatedIssueId: to, type: kind } });
      if (!d.issueRelationCreate.success) throw new LinearError('Linear did not link the issues.');
    },
    // Takes relation id off both its issues; one that is gone already is off.
    async unrelateIssues(id) {
      try {
        const d = await call('mutation($id: String!) { issueRelationDelete(id: $id) { success } }', { id });
        if (!d.issueRelationDelete.success) throw new LinearError('Linear did not unlink the issues.');
      } catch (e) { if (!e.notFound) throw e; }
    },
    // Makes identifier a sub-issue of parent (TEAM-n), or of none with null.
    async setParent(identifier, parent) {
      const d = await call('mutation($id: String!, $parentId: String) { issueUpdate(id: $id, input: { parentId: $parentId }) { success } }', { id: identifier, parentId: parent });
      if (!d.issueUpdate.success) throw new LinearError('Linear did not change the parent issue.');
    },
    // The state each of tickets (TEAM-n) is in and whose it is, ISSUES_READ a query, each query's page as long as its
    // tickets. → a Map of identifier → {name: its state's, place: placeOf that state, assignee: id or null}, without one
    // Linear no longer has
    async issueStates(tickets) {
      const states = new Map();
      for (let k = 0; k < tickets.length; k += ISSUES_READ) {
        const asked = tickets.slice(k, k + ISSUES_READ);
        const { issues } = await call('query($filter: IssueFilter!, $count: Int!) { issues(first: $count, filter: $filter) { nodes { identifier state { name type } assignee { id } } } }', { filter: { or: asked.map(ticketFilter) }, count: asked.length });
        for (const i of issues.nodes) states.set(i.identifier, { name: i.state.name, place: placeOf(i.state), assignee: i.assignee?.id ?? null });
      }
      return states;
    },
    // → {identifier, team, assignee, state: {id, name, type}, project: {id, name} or null} or null when Linear has no
    // such issue.
    async issue(identifier) {
      try {
        const d = await call('query($id: String!) { issue(id: $id) { identifier team { key } assignee { id } state { id name type } project { id name } } }', { id: identifier });
        return d.issue ? { identifier: d.issue.identifier, team: d.issue.team.key, assignee: d.issue.assignee?.id ?? null, state: d.issue.state, project: d.issue.project ?? null } : null;
      } catch (e) { if (e.notFound) return null; throw e; }
    },
    // What identifier's writer wrote, with its link. → {title, body, url}
    async issueWords(identifier) {
      const { issue } = await call('query($id: String!) { issue(id: $id) { title description url } }', { id: identifier });
      return { title: issue.title, body: issue.description ?? '', url: issue.url };
    },
    // Whether Linear has closed identifier (completed or canceled) or no longer has it.
    async issueClosed(identifier) {
      const issue = await this.issue(identifier);
      return !issue || ['completed', 'canceled'].includes(issue.state.type);
    },
    // → the comment's id
    async commentIssue(identifier, body) {
      return (await this.postComment(identifier, body)).id;
    },
    // A comment on issue identifier, as commentIssue posts it, under an id made here and noted as ours before it goes,
    // so no listener hears it as the owner's, even one that reads it before this returns. A failed post keeps its id
    // noted: Linear may have made the comment all the same
    // ([One hub-wide record of our own posts](../docs/adr/2026-12-14-1406-one-hub-wide-record-of-our-own-posts.md)).
    // [Linear shows a task's messages, questions and prototypes, each as a comment of its own](../docs/adr/2026-12-26-0544-linear-shows-a-tasks-messages-each-as-a-comment-of-its-own.md)
    // id: the comment's, a UUID the caller may make from what it posts, so the same words sent again are one comment:
    // Linear refuses an id it has, and a post that fails is looked up by its id before it counts as failed. parent: the
    // first comment of the thread this one replies in; when that is gone, the comment goes on the issue itself.
    // → {id, url}
    /** @param {string} identifier @param {string} body @param {{id?: string, parent?: string}} [at] */
    async postComment(identifier, body, { id = crypto.randomUUID(), parent } = {}) {
      await noteOurs('linear', id);
      try {
        const d = await call('mutation($input: CommentCreateInput!) { commentCreate(input: $input) { success comment { id url } } }', { input: { id, issueId: identifier, body, ...(parent ? { parentId: parent } : {}) } });
        if (!d.commentCreate.success) throw new LinearError('Linear did not post the comment.');
        return d.commentCreate.comment;
      } catch (e) {
        const made = await call('query($id: String!) { comment(id: $id) { id url } }', { id }).catch(() => null);
        if (made?.comment) return made.comment;
        if (parent && e.notFound) return this.postComment(identifier, body, { id });
        throw e;
      }
    },
    // Replaces the words of comment id. → whether Linear still has it
    async editComment(id, body) {
      try {
        const d = await call('mutation($id: String!, $input: CommentUpdateInput!) { commentUpdate(id: $id, input: $input) { success } }', { id, input: { body } });
        if (!d.commentUpdate.success) throw new LinearError('Linear did not edit the comment.');
        return true;
      } catch (e) { if (e.notFound) return false; throw e; }
    },
    // Puts a PNG in Linear's own storage, for the workspace to see. → its url, for a comment's Markdown
    async uploadPicture(filename, png) {
      const contentType = 'image/png';
      const d = await call('mutation($contentType: String!, $filename: String!, $size: Int!) { fileUpload(contentType: $contentType, filename: $filename, size: $size) { success uploadFile { uploadUrl assetUrl headers { key value } } } }', { contentType, filename, size: png.length });
      const file = d.fileUpload.uploadFile;
      if (!d.fileUpload.success || !file) throw new LinearError('Linear did not take the picture.');
      const headers = { 'content-type': contentType, 'cache-control': 'public, max-age=31536000', ...Object.fromEntries(file.headers.map((h) => [h.key, h.value])) };
      let r;
      try { r = await fetch(file.uploadUrl, { method: 'PUT', headers, body: png, signal: AbortSignal.timeout(30_000) }); } catch (e) { throw new LinearError(`Could not reach Linear's storage: ${e.message}`); }
      if (!r.ok) throw new LinearError(`Linear's storage answered ${r.status} to the picture.`);
      return file.assetUrl;
    },
    // docs/adr/2026-12-05-1458-comments-on-a-boards-linear-issues-reach-its-tasks.md
    // [A board can mirror each task's thread on its Linear issue](../docs/adr/2026-12-07-0100-a-board-can-mirror-each-tasks-thread-on-its-linear-issue.md)
    // [Any session subscribes to a Linear project or ticket](../docs/adr/2026-12-09-0130-any-session-subscribes-to-a-linear-project-or-ticket.md)
    // The comments created after since on the issues of projects (each an id, else a name) and on tickets (TEAM-n),
    // every one, oldest first: one query for them all whatever their count, read 100 a page by the page's cursor. Throws
    // when any page fails, so a reader's mark stays put until every page has read.
    // → [{id, body, createdAt, url, issue: its identifier, project: its issue's project's id or null, root: the
    // first comment of its thread, its own id unless it is a reply, author: the writer's {id, name}, or null, ours:
    // whether kickflip posted it}]
    async issueComments({ projects = [], tickets = [] }, { since }) {
      const filter = { issue: { or: [...projects.map((p) => ({ project: projectFilter(p) })), ...tickets.map(ticketFilter)] }, createdAt: { gt: since } };
      const nodes = [];
      for (let after = null; ;) {
        const { comments: page } = await call('query($filter: CommentFilter!, $after: String) { comments(first: 100, after: $after, filter: $filter) { nodes { id body createdAt url parent { id } user { id name } issue { identifier project { id } } } pageInfo { hasNextPage endCursor } } }', { filter, after });
        nodes.push(...page.nodes);
        if (!page.pageInfo.hasNextPage) break;
        after = page.pageInfo.endCursor;
      }
      return nodes.map((c) => ({ id: c.id, body: c.body, createdAt: c.createdAt, url: c.url, issue: c.issue?.identifier ?? null, project: c.issue?.project?.id ?? null, root: c.parent?.id ?? c.id, author: c.user ? { id: c.user.id, name: c.user.name } : null, ours: isOurs({ place: 'linear', id: c.id }) }))
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    },
    // [The ticket feed carries state, assignee and title changes](../docs/adr/2026-12-09-0224-the-ticket-feed-carries-state-assignee-and-title-changes.md)
    // The issues updated after since in projects (each an id, else a name) or among tickets (TEAM-n), every one, read
    // NEWS_ISSUES a page by the page's cursor, each with the changes of state, assignee and title in every history entry
    // made after since. An issue's first NEWS_HISTORY entries come with it; while it has more, they are read on by
    // cursor, NEWS_HISTORY_READS issues to a query, until none is left or, should the pages run newest first, one
    // reaches since: nothing here leans on the order Linear lists history in. Linear multiplies nested page sizes into a
    // query's complexity, and each query's pages stay well under its limit. A state set as the issue was made, from
    // none, is no change. Throws when any page fails, so a reader's mark stays put until every page has read.
    // → [{identifier, title, url, createdAt, project: its id or null, creator: name or null, ours: whether kickflip
    // created it, changes: [{field: state | assignee | title, from, to: a name or title, or null, by: the actor's name,
    // or null for an integration's, at, ours: whether kickflip made it}], oldest first}], oldest created first
    async ticketNews({ projects = [], tickets = [] }, { since }) {
      const filter = { or: [...projects.map((p) => ({ project: projectFilter(p) })), ...tickets.map(ticketFilter)], updatedAt: { gt: since } };
      const issues = [];
      for (let after = null; ;) {
        const { issues: page } = await call(`query($filter: IssueFilter!, $after: String) { issues(first: ${NEWS_ISSUES}, after: $after, orderBy: updatedAt, filter: $filter) { nodes { id identifier title url createdAt project { id } creator { name } history(first: ${NEWS_HISTORY}) { ${HISTORY_FIELDS} } } pageInfo { hasNextPage endCursor } } }`, { filter, after });
        issues.push(...page.nodes.map((i) => ({ ...i, entries: [...i.history.nodes], more: i.history.pageInfo })));
        if (!page.pageInfo.hasNextPage) break;
        after = page.pageInfo.endCursor;
      }
      // An issue's history still to read: a next page, unless its pages run newest first and already reach since.
      const shortOf = (i) => {
        const ats = i.entries.map((h) => h.createdAt);
        const newestFirst = ats.length > 1 && ats[0] > ats.at(-1);
        return i.more.hasNextPage && !(newestFirst && ats.at(-1) <= since);
      };
      for (let short = issues.filter(shortOf); short.length; short = short.filter(shortOf)) {
        for (let k = 0; k < short.length; k += NEWS_HISTORY_READS) {
          const round = short.slice(k, k + NEWS_HISTORY_READS);
          const d = await call(`query { ${round.map((i, n) => `h${n}: issue(id: ${JSON.stringify(i.identifier)}) { history(first: ${NEWS_HISTORY}, after: ${JSON.stringify(i.more.endCursor)}) { ${HISTORY_FIELDS} } }`).join(' ')} }`);
          round.forEach((i, n) => { i.entries.push(...d[`h${n}`].history.nodes); i.more = d[`h${n}`].history.pageInfo; });
        }
      }
      const changesOf = (h) => [['state', h.fromState?.name, h.toState?.name, h.toState?.id], ['assignee', h.fromAssignee?.name, h.toAssignee?.name, h.toAssignee?.id], ['title', h.fromTitle, h.toTitle]]
        .filter(([field, from, to]) => (from ?? null) !== (to ?? null) && !(field === 'state' && !from))
        .map(([field, from, to, value]) => ({ field, from: from ?? null, to: to ?? null, by: h.actor?.name ?? null, at: h.createdAt, ours: isOurs({ place: 'linear', id: editKey(h.id, field, value) }) }));
      return issues.map((i) => ({
        identifier: i.identifier, title: i.title, url: i.url, createdAt: i.createdAt, project: i.project?.id ?? null, creator: i.creator?.name ?? null, ours: isOurs({ place: 'linear', id: i.id }),
        changes: i.entries.filter((h) => h.createdAt > since).flatMap(changesOf).sort((a, b) => a.at.localeCompare(b.at)),
      })).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    },
    // identifier as `kickflip tickets show` heads it. → {ticket, title, state: its name, assignee: a name or null, url},
    // or null when Linear has no such issue
    async ticketView(identifier) {
      try {
        const { issue: i } = await call('query($id: String!) { issue(id: $id) { identifier title url state { name } assignee { name } } }', { id: identifier });
        return i ? { ticket: i.identifier, title: i.title, state: i.state?.name ?? null, assignee: i.assignee?.name ?? null, url: i.url } : null;
      } catch (e) { if (e.notFound) return null; throw e; }
    },
    async assignIssue(identifier, assignee) {
      const d = await call('mutation($id: String!, $assigneeId: String!) { issueUpdate(id: $id, input: { assigneeId: $assigneeId }) { success issue { ' + EDIT_HISTORY + ' } } }', { id: identifier, assigneeId: assignee });
      if (!d.issueUpdate.success) throw new LinearError('Linear did not assign the issue.');
      await noteEdit(identifier, d.issueUpdate.issue, 'assignee', assignee);
    },
    // Moves issue, as issue() read it, toward target, one way: its team's states are looked up only for a move forward.
    // todo takes an issue only from Backlog.
    // → the state's name when the issue moved, else null (there or past it, or no state fits the target).
    async moveIssue(issue, target) {
      if (target === 'todo' ? placeOf(issue.state) !== 'backlog' : stageOf(issue.state) >= STAGES[target]) return null;
      const state = stateFor((await team(issue.team)).states.nodes, target);
      return state ? setState(issue, state) : null;
    },
    // Moves a completed or canceled issue back to an open state, stateFor's to ('reopen' or 'restart'). → the state's name
    async reopenIssue(issue, to = 'reopen') {
      const state = stateFor((await team(issue.team)).states.nodes, to);
      if (!state) throw new LinearError(`Linear's ${issue.team} team has no open state.`);
      return setState(issue, state);
    },
    // An open issue whose work restarts goes to the started state, back from review too. → the state's name, or null
    async restartIssue(issue) {
      if (stageOf(issue.state) === STAGES.started) return null;
      const state = stateFor((await team(issue.team)).states.nodes, 'started');
      return state ? setState(issue, state) : null;
    },
  };
  // Notes an edit that set field (state or assignee) to value as ours, by the newest history entry that changes field,
  // read from the edit's own answer, or once more when that doesn't hold it yet. An edit neither read shows stays
  // unnoted, and the edit itself stands whatever the second read does.
  async function noteEdit(identifier, answered, field, value) {
    const to = field === 'state' ? 'toState' : 'toAssignee';
    const entryOf = (issue) => {
      const newest = issue?.history.nodes.find((h) => h[to]);
      return newest?.[to].id === value ? newest.id : null;
    };
    const entry = entryOf(answered) ?? entryOf((await call(`query($id: String!) { issue(id: $id) { ${EDIT_HISTORY} } }`, { id: identifier }).catch(() => null))?.issue);
    if (entry) await noteOurs('linear', editKey(entry, field, value));
  }
  // → the state's name
  async function setState(issue, state) {
    const d = await call(`mutation($id: String!, $stateId: String!) { issueUpdate(id: $id, input: { stateId: $stateId }) { success issue { ${EDIT_HISTORY} } } }`, { id: issue.identifier, stateId: state.id });
    if (!d.issueUpdate.success) throw new LinearError('Linear did not move the issue.');
    await noteEdit(issue.identifier, d.issueUpdate.issue, 'state', state.id);
    return state.name;
  }
  return api;
}

const STAGES = { started: 1, review: 2, done: 3, wontdo: 3 };
export function stageOf(state) {
  if (['completed', 'canceled'].includes(state.type)) return 3;
  if (state.type === 'started') return /review/i.test(state.name) ? 2 : 1;
  return 0;
}
// [A Linear ticket and its task follow each other between Backlog and Todo](../docs/adr/2026-12-22-0510-a-linear-ticket-and-its-task-follow-each-other-between-backlog-and-todo.md)
// The place a ticket's state is, as board/lane-of.mjs ticketPlace names a task's: backlog, todo, or null for any other.
const PLACES = { backlog: 'backlog', unstarted: 'todo' };
const placeOf = (state) => PLACES[state?.type] ?? null;

// A team's workflow state for a card's target, by Linear's state type and then by name: backlog and todo are the first
// backlog-type and unstarted-type state, whatever its name; started is the started-type
// state named In Progress, else the first started one not about review; review is a started-type state whose name
// says review, else none; done is the completed-type state named Done, else the first completed one. A reopen takes the
// review state, else the started one, else the first unstarted one; a restart, a reopen whose work starts, the started
// one first.
export function stateFor(states, target) {
  const sorted = [...states].sort((a, b) => a.position - b.position);
  const of = (type) => sorted.filter((s) => s.type === type);
  const review = (s) => /review/i.test(s.name);
  if (target === 'backlog') return of('backlog')[0] || null;
  if (target === 'todo') return of('unstarted')[0] || null;
  if (target === 'started') return of('started').find((s) => /^in progress$/i.test(s.name)) || of('started').find((s) => !review(s)) || null;
  if (target === 'review') return of('started').find(review) || null;
  if (target === 'reopen') return stateFor(states, 'review') || stateFor(states, 'started') || of('unstarted')[0] || null;
  if (target === 'restart') return stateFor(states, 'started') || stateFor(states, 'reopen');
  if (target === 'wontdo') return of('canceled')[0] || null;
  if (target === 'done') return of('completed').find((s) => /^done$/i.test(s.name)) || of('completed')[0] || null;
  return null;
}

// Checks the key with Linear and saves it, as refused when Linear refuses it. Any other failure saves nothing.
// → linearStatus()
export async function saveLinearKey(key, { fetch } = {}) {
  const k = typeof key === 'string' ? key.trim() : '';
  if (!k || /\s/.test(k) || k.length > 200) throw new LinearError('Paste a Linear personal API key.', 400);
  const now = new Date().toISOString();
  let refused = false;
  const who = await linearClient(k, { fetch, checked: (works) => { refused = !works; } }).viewer().catch((e) => { if (!refused) throw e; return null; });
  writeSecret('linear', who ? { key: k, ...who, saved_at: now } : { key: k, saved_at: now, refused_at: now });
  return linearStatus();
}

// Remembers whether Linear refused the saved key, from the newest answer to a call with it.
function markChecked(key, works) {
  const saved = readLinearKey();
  if (saved?.key !== key || Boolean(saved.refused_at) === !works) return;
  const { refused_at: _, ...rest } = saved;
  writeSecret('linear', works ? rest : { ...rest, refused_at: new Date().toISOString() });
}

export function removeLinearKey() {
  writeSecret('linear', null);
  return linearStatus();
}

// A client over the saved key, or null when none is saved. Its calls keep the key's refused_at up to date.
export function savedClient({ fetch } = {}) {
  const saved = readLinearKey();
  return saved ? { ...linearClient(saved.key, { fetch, checked: (works) => markChecked(saved.key, works) }), saved } : null;
}

// The comment with this id on ticket's issue, made at at, read from Linear: only one the owner wrote, as the saved key's
// user, and not one of kickflip's own. → issueComments' comment, or null, with no key saved too
export async function ownersComment(ticket, { id, at }) {
  const linear = savedClient();
  const me = linear?.saved.viewer?.id;
  if (!me) return null;
  const comments = await linear.issueComments({ tickets: [ticket] }, { since: new Date(Date.parse(at) - 1).toISOString() });
  return comments.find((c) => c.id === id && c.issue === ticket && !c.ours && c.author?.id === me) ?? null;
}
