// docs/adr/2026-12-05-0225-boards-post-and-hear-kfb-comments-on-their-linear-project.md
// Boards whose tickets are in Linear talk through comments on their ticket project: each post is a comment opening with
// the board's !kfb line ("!kfb Love's Hub Orchestrator board"), and the hub's GitHub poll reads each such project's new
// !kfb comments in one query, waking every board on the project but the poster's with a kfb-heard event. Nothing is
// drawn on the board, and a board takes part only while its ticket source is Linear and Hub's Linear key works.
import { appendEvent, kfbStateFile, readJSON, saveJSON } from './boards.mjs';
import { LINEAR_NEEDS_KEY, linearWorks, savedClient } from './linear.mjs';
import { storedTickets } from '../board/settings.mjs';
import { BoardError } from '../board/checks.mjs';

const KFB = '!kfb ';

// The line opening each of a board's posts: the Linear key's person by first name, then the board's title.
export const kfbLine = (person, title) => `${KFB}${String(person).trim().split(/\s+/)[0]}'s ${String(title).trim().replace(/\s+board$/i, '')} board`;

// The Linear source of board, while its tickets are in Linear. → {workspace, team, project}, or null
const linearSource = (board) => {
  const source = storedTickets(board.tickets);
  return source?.source === 'linear' ? source : null;
};

// board.mjs kfb: posts text on board's Linear project under its !kfb line. → {url, line}
export async function postKfb(board, text) {
  const source = linearSource(board);
  if (!source) throw new BoardError('!kfb posts go on the board’s Linear project, and this board’s tickets aren’t in Linear.');
  const words = String(text ?? '').trim();
  if (!words) throw new BoardError('Write what to post.');
  if (!linearWorks()) throw new BoardError(LINEAR_NEEDS_KEY);
  const linear = savedClient();
  const line = kfbLine(linear.saved.viewer.name, board.title);
  return { url: await linear.commentProject(source, `${line}\n\n${words}`), line };
}

// One poll's hearing over boards: for each Linear project a board's tickets are in, one read of its !kfb comments since
// the last one heard (kfb-heard.json), each posted as a kfb-heard event to every board on it whose !kfb line it doesn't
// open with. A project's first poll reads nothing and starts from now. failed takes what couldn't be read or told.
export async function hearKfb(boards, failed, now = new Date().toISOString()) {
  if (!linearWorks()) return;
  const projects = new Map();
  for (const board of boards) {
    const source = linearSource(board);
    if (!source) continue;
    const key = `${source.workspace}/${source.project}`;
    projects.set(key, { project: source.project, boards: [...(projects.get(key)?.boards || []), board] });
  }
  if (!projects.size) return;
  const linear = savedClient();
  const state = readJSON(kfbStateFile(), { since: {} });
  for (const [key, { project, boards: listening }] of projects) {
    const since = state.since[key];
    if (!since) { state.since[key] = now; continue; }
    let comments;
    try { comments = await linear.projectComments(project, { start: KFB, since }); } catch (e) { failed.push(`could not read the !kfb posts on Linear project ${project} (${e.message})`); continue; }
    for (const c of comments) {
      const [line, ...rest] = c.body.split('\n');
      const post = { line: line.trim(), author: c.author, text: rest.join('\n').trim(), url: c.url, at: c.createdAt };
      for (const board of listening) {
        if (post.line === kfbLine(linear.saved.viewer.name, board.title)) continue;
        try { await appendEvent(board, 'kfb-heard', post); } catch (e) { failed.push(`${board.route}: could not tell the orchestrator of a !kfb post (${e.message})`); }
      }
      state.since[key] = c.createdAt;
    }
  }
  saveJSON(kfbStateFile(), state);
}
