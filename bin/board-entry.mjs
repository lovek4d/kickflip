// [Only the hub starts a board's orchestrator](../docs/adr/2026-12-25-1300-only-the-hub-starts-a-boards-orchestrator.md)
// `kickflip board [<name>]` (./kickflip-commands.mjs), which /kickflip board runs in any Claude session: how to open the
// board's own orchestrator and how to send it work, or how to make a board of a repo that has none. It changes nothing.
// io is the CLI's own: args, fail(msg, code), out and readManifest.
import { boardsOn, joinLine, topOf } from './join-folder.mjs';
import { watcherCommand } from './install.mjs';
import { isBoardSite, listBoards } from '../hub/boards.mjs';
import { currentRoute, routeFromName, routeRecord } from '../hub/routes.mjs';
import { cloneRoot } from '../shared/repos.mjs';

// What the calling session is told of a board. session: its own id, which the board's owner record names when the hub
// started it as the orchestrator.
function boardLines(board, session) {
  const { route, title } = board;
  if (session && board.owner?.session === session) {
    return [`This session is the orchestrator of ${title} (/${route}). Launch its watcher as a background task (run_in_background, never &): ${watcherCommand(route, session, cloneRoot())}`];
  }
  return [
    `${title} (/${route}) has an orchestrator of its own, which the hub starts; no other session becomes it.`,
    `  Open it in a terminal:            kickflip attach ${route}`,
    `  Send it this session's work:      /kickflip handoff ${route}`,
  ];
}

export function sayBoard({ args, fail, out, readManifest }, { session = process.env.CLAUDE_CODE_SESSION_ID, cwd = process.cwd() } = {}) {
  const flag = Object.keys(args).find((k) => k !== '_');
  if (flag) fail(`board takes no --${flag}: only the hub starts a board's orchestrator, and no session joins as one. kickflip board <name> says how to open it and how to send it work`, 2);
  if (args._.length > 1) fail('board takes one name: kickflip board [<name>]', 2);
  const [name] = args._;
  const manifest = readManifest();
  const boards = listBoards(manifest);
  const say = (found, before = []) => out([...before, ...found.flatMap((b) => boardLines(b, session))].join('\n'));
  if (name !== undefined) {
    const route = currentRoute(routeFromName(name));
    const board = boards.find((b) => b.route === route) ?? boards.find((b) => b.title.toLowerCase() === name.toLowerCase());
    if (board) return say([board]);
    const site = routeRecord(manifest.sites, route);
    if (site && !isBoardSite(site)) fail(`/${route} is a page, not a board`, 2);
    if (routeRecord(manifest.closed, route)) fail(`/${route} is closed; reopen it in Hub settings`, 2);
  }
  const missing = name === undefined ? [] : [`No board is named ${name}.`];
  const folder = topOf(cwd);
  const here = folder ? boardsOn(manifest, folder).map(([route]) => boards.find((b) => b.route === route)) : [];
  if (here.length) return say(here, missing);
  if (folder) return out([...missing, `The repo at ${folder} has no board. To make one, with an orchestrator of its own, run in that folder: ${name === undefined ? 'kickflip join --name "<Board name>"' : joinLine(routeFromName(name), name)}`].join('\n'));
  out([...missing, `The boards: ${boards.map((b) => `${b.title} (/${b.route})`).join(', ') || 'none yet'}. To make one, run kickflip join in its repo's folder.`].join('\n'));
}
