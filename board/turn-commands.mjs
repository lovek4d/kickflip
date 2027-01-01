// [One heavy job runs at a time on the host](../docs/adr/2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md)
// [Only lands, benchmarks and Builds take turns](../docs/adr/2026-12-31-1130-only-lands-benchmarks-and-builds-take-turns.md)
// The board commands of the host's one line for heavy work. turn.mjs runs them.
import { UsageError } from './command-flags.mjs';
import { on, path as file, value, words } from './command-record.mjs';
import { LINE_WORDS } from './line-length.mjs';

const ID = { ...value("the entry's short id, as turn lists it"), name: 'id' };

/** @type {Record<string, import('./command-record.mjs').Command>} */
export const TURN_COMMANDS = {
  turn: {
    says: "Runs a heavy command (a big build, a long test run) with its own output and exit code; screenshots, a page check, one test file and a type check aren't heavy, so run them plainly. It starts at once, and waits only while a benchmark has the host's turn or the host is busy. With quiet it is a benchmark: it takes the turn itself, after every land, runs alone, and is stopped after 10 minutes; a benchmark of many runs takes runs, and each run a turn of its own. With no command, lists what holds the turn, what runs beside it and the line, each with its short id. New words for the task's builder stop it, with no result. One still going after 45 seconds runs on and the call says so: call it again with the same inputs to wait on it.",
    more: "On the CLI the command goes after --: turn --quiet -- node bench.mjs. It works from any folder, with or without a task or --site. Only lands, benchmarks and builds take turns, beside the nightly suite and the hub's restart. The line's order: tasks on Force run, the owner's taps on Build, entries placed by hand, bumped tasks, lands, the nightly suite, a blocked task's lands, benchmarks, the boards taking turns, and last a base branch's build the owner didn't start, which stops for any other work that joins and goes again once the line is empty. A benchmark that has its turn waits up to 10 minutes for the commands already running, and new ones wait for it; its 10 minutes count from its own start. Between two of its --runs whatever goes before it in the line goes, such as the owner's tap on Build; the first run that fails is the last. Commands a busy host held start one at a time once it eases, a minute apart, in the line's order. The same benchmark isn't started twice while one waits or runs. A command run inside another never waits. New words end it with exit code 75. The 45 seconds are a tool call's.",
    args: [{ ...value('the command and its arguments, one word each; a single one is run by the shell, so it can hold a pipe'), name: 'command', list: true, optional: true }],
    flags: {
      dir: file('the folder it runs in', { value: '<dir>', more: 'The current folder without it.' }),
      quiet: on("a benchmark: it waits its turn in the host's one line, commands and builders' own tests wait for it, and its last line says whether it ran alone, with the times"),
      runs: value('with quiet: how many times to run the command, each in a turn of its own under 10 minutes, with its number, from 1, in KICKFLIP_BENCHMARK_RUN', { value: '<n>' }),
      now: on('runs at once, beside a benchmark and on a busy host too, for a small command that can\'t wait; a benchmark it runs beside is told its numbers may be off'),
      report: on('how the line did: by kind, how many ran, their median and longest wait and how many ran beside it, then how long the host sat with work waiting, how long it was busy and what waited for that'),
      days: value('with report: how many days back, 1 by default and 30 at most', { value: '<n>' }),
    },
    run: async (site, argv, f) => {
      const { lineLines, reportLines, runInTurn } = await import('./turn.mjs');
      if (f.days !== undefined && !f.report) throw new UsageError('turn --days goes with --report');
      if (f.runs !== undefined && !f.quiet) throw new UsageError('turn --runs goes with --quiet');
      if (!argv.length) {
        if (f.quiet || f.now || f.dir) throw new UsageError('turn needs its command: turn -- <command>');
        const days = Number(f.days ?? 1);
        if (!Number.isInteger(days) || days < 1 || days > 30) throw new UsageError(`turn --days takes a whole number from 1 to 30, not "${f.days}"`);
        return { lines: await (f.report ? reportLines(days) : lineLines()) };
      }
      if (f.report) throw new UsageError('turn --report takes no command');
      if (f.quiet && f.now) throw new UsageError('a benchmark runs alone, so --quiet and --now go apart');
      const runs = Number(f.runs ?? 1);
      if (!Number.isInteger(runs) || runs < 1) throw new UsageError(`turn --runs takes a whole number from 1, not "${f.runs}"`);
      await runInTurn(site, argv, { ...f, runs });
    },
  },
  'turn move': {
    says: "Moves a waiting entry of the host's line, any board's, for its orchestrator: first, or right before another, such as an urgent benchmark, which else waits behind every land. It stays there whatever is bumped after; tasks on Force run and the owner's taps on Build stay ahead, and a base branch's build the owner didn't start stays last.",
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
    says: "Stops a running turn command, any board's, with every process under it, for an orchestrator: the one with the id given, else the benchmark that holds the host's turn. Its task's thread says who and why. For a land, a test run or a build it stops nothing and names that run's own stop.",
    args: [{ ...ID, optional: true }],
    flags: { text: words(`why, ${LINE_WORDS}`, { required: true }) },
    run: async (_, [id], f) => {
      if (f.text === undefined) throw new UsageError(`turn stop takes --text: why, ${LINE_WORDS}`);
      return (await import('./turn.mjs')).stopHolder(f.text, { id });
    },
  },
};
