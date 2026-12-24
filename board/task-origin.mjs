// Where a task item add files came from. docs/adr/2026-12-24-0042-every-task-an-agent-files-names-its-parent.md: one an
// agent files names its parent, but for what the board itself reports, which names that event instead.
import { fail, needSite } from './checks.mjs';
import { readEvents } from './files.mjs';

// The events the board reports that a task is filed because of, each as the Original task of the task filed from it.
const BOARD_EVENTS = {
  'suite-passed': ({ sha, night }) => `From the nightly suite passing on main at ${sha} for the night of ${night}`,
};

// Refuses a task filed with no origin, or with two. filed: the orchestrator's own item add on a board. An ask's filing and
// an imported ticket are someone's own words, and need none. → for --from-event, the task's source (createItem's Source).
export async function originOf(site, { filed, parent, fromAsk, fromEvent, imported }) {
  if (fromEvent === undefined) {
    if (filed && parent === undefined && fromAsk === undefined && !imported) fail('name the task it came from with --parent');
    return undefined;
  }
  if (parent !== undefined) fail('--from-event files a task with no parent: drop --parent or --from-event');
  if (fromAsk !== undefined) fail('pass --from-ask or --from-event, not both');
  const event = (await readEvents(needSite(site))).find((e) => e.id === fromEvent && Object.hasOwn(BOARD_EVENTS, e.kind));
  if (!event) fail(`no ${Object.keys(BOARD_EVENTS).join(' or ')} event "${fromEvent}" in this site's data/events.jsonl`);
  return { kind: 'board', why: BOARD_EVENTS[event.kind](event.data) };
}
