// [One heavy job runs at a time on the host](../docs/adr/2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md)
// The board commands of the host's one line for heavy work. turn.mjs runs them.
import { UsageError } from './command-flags.mjs';
import { on, path as file, value, words } from './command-record.mjs';
import { LINE_WORDS } from './line-length.mjs';

const ID = { ...value("the entry's short id, as turn lists it"), name: 'id' };

/** @type {Record<string, import('./command-record.mjs').Command>} */
export const TURN_COMMANDS = {
  turn: {
    says: "Runs a heavy command (a benchmark, a whole test suite, a big build) in the host's one line, so one heavy job runs at a time on it, whichever board's: it waits its turn behind the lands, and while the host is busy, runs with its own output and exit code, and frees the turn as it ends. With no command, lists what holds the turn and the line, each with its short id. New words for the task's builder stop it, with no result. One still going after 45 seconds runs on and the call says so: call it again with the same inputs to wait on it.",
    more: "On the CLI the command goes after --: turn --quiet -- node bench.mjs. It works from any folder, with or without a task or --site. The line's order: the owner's taps on Build, entries placed by hand, tasks on Force run, bumped tasks, lands, then checks, test scripts, builds an agent asked for and turn commands by when they were asked, the boards taking turns, a blocked task's after those, and last a base branch's build the owner didn't start, which stops for any other work that joins and goes again once the line is empty. A command run inside a turn never waits for another. New words end it with exit code 75. The 45 seconds are a tool call's.",
    args: [{ ...value('the command and its arguments, one word each; a single one is run by the shell, so it can hold a pipe'), name: 'command', list: true, optional: true }],
    flags: {
      dir: file('the folder it runs in', { value: '<dir>', more: 'The current folder without it.' }),
      quiet: on("a benchmark: a builder's own small test runs wait for it too, and its last line says whether it ran alone, with the times"),
      now: on('runs at once, beside whatever holds the turn and on a busy host too, for a small command that can\'t wait; a benchmark it runs beside is told its numbers may be off'),
      report: on('how the line did: by kind, how many ran, their median and longest wait and how many ran beside it, then how long the host sat with work waiting'),
      days: value('with report: how many days back, 1 by default and 30 at most', { value: '<n>' }),
    },
    run: async (site, argv, f) => {
      const { lineLines, reportLines, runInTurn } = await import('./turn.mjs');
      if (f.days !== undefined && !f.report) throw new UsageError('turn --days goes with --report');
      if (!argv.length) {
        if (f.quiet || f.now || f.dir) throw new UsageError('turn needs its command: turn -- <command>');
        const days = Number(f.days ?? 1);
        if (!Number.isInteger(days) || days < 1 || days > 30) throw new UsageError(`turn --days takes a whole number from 1 to 30, not "${f.days}"`);
        return { lines: await (f.report ? reportLines(days) : lineLines()) };
      }
      if (f.report) throw new UsageError('turn --report takes no command');
      if (f.quiet && f.now) throw new UsageError('a benchmark runs alone, so --quiet and --now go apart');
      await runInTurn(site, argv, f);
    },
  },
  'turn move': {
    says: "Moves a waiting entry of the host's line, any board's, for its orchestrator: first, or right before another. It stays there whatever is bumped after; the owner's taps on Build stay ahead, and a base branch's build the owner didn't start stays last.",
    more: "Its task's thread says it was moved.",
    args: [ID],
    flags: { first: on('to the head of the line'), before: value('the entry it goes right before', { value: '<id>' }) },
    run: async (_, [id], f) => {
      if (Boolean(f.first) === (f.before !== undefined)) throw new UsageError('turn move takes --first or --before <id>');
      return (await import('./turn.mjs')).moveEntry(id, f);
    },
  },
  'turn now': {
    says: "Starts a waiting entry of the host's line at once, beside whatever holds the turn, for an orchestrator. The order of the rest stays.",
    more: 'A benchmark that holds the turn is told its numbers may be off.',
    args: [ID],
    run: async (_, [id]) => (await import('./turn.mjs')).startEntry(id),
  },
  'turn stop': {
    says: "Stops the turn command that holds the host's turn, any board's, with every process under it, for an orchestrator; its task's thread says who and why, and the next in line starts. For a land, a check or a build it stops nothing and names that run's own stop.",
    flags: { text: words(`why, ${LINE_WORDS}`, { required: true }) },
    run: async (_, __, f) => {
      if (f.text === undefined) throw new UsageError(`turn stop takes --text: why, ${LINE_WORDS}`);
      return (await import('./turn.mjs')).stopHolder(f.text);
    },
  },
};
