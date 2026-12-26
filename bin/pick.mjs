// The CLI's one picker: fzf, over the names a command could take when it was given none
// ([A command given no name offers a pick](../docs/adr/2026-12-25-0445-a-command-given-no-name-offers-a-pick.md)).
import fs from 'node:fs';
import path from 'node:path';
import { spawnAndWait } from '../shared/waiting-command.mjs';

// Looked for without starting it, so a command that can't pick never runs fzf.
const hasFzf = () => (process.env.PATH || '').split(path.delimiter).some((dir) => {
  try { fs.accessSync(path.join(dir, 'fzf'), fs.constants.X_OK); return true; } catch { return false; }
});

// rows: [{line}], line the tab-separated columns fzf shows; byName: typing filters on the first column alone.
// → {row}, the picked row, or null for Escape; null when fzf failed to run.
function pickWithFzf(rows, { prompt, header, byName = false }) {
  const picked = spawnAndWait('fzf', ['--delimiter', '\t', '--with-nth', '2..', '--prompt', `${prompt} > `, '--header', header, '--no-sort', ...(byName ? ['--nth', '1'] : [])], {
    input: rows.map((r, i) => `${i}\t${r.line}`).join('\n'), stdio: ['pipe', 'pipe', 'inherit'], encoding: 'utf8',
  });
  // 130 is Escape or Ctrl-C, 1 an enter with nothing matching.
  if (picked.status === 130 || picked.status === 1 || picked.signal) return { row: null };
  return picked.status === 0 ? { row: rows[Number(picked.stdout.split('\t')[0])] ?? null } : null;
}

// The pickers over the CLI's own fail(msg, code) and out. terminal(): whether both ends are a terminal; port: the hub's.
export function pickers({ fail, out, terminal, port }) {
  const canPick = () => terminal() && hasFzf();

  // In a terminal with fzf, the row picked of rows [{name, line}], name what the command would be given; else the names,
  // one a line, and how to give one, exit 2. → the row, or null after saying nothing was done
  function pickName(rows, { usage, prompt, header, byName, note, nothing = 'Nothing was done.' }) {
    const picked = canPick() ? pickWithFzf(rows, { prompt, header, byName }) : null;
    if (!picked) {
      const install = hasFzf() ? [] : ['To pick from a list instead: brew install fzf'];
      fail([`name one: kickflip ${usage}`, ...rows.map((r) => r.name), ...install, ...(note ? [note] : [])].join('\n'), 2);
    }
    if (!picked.row) out(nothing);
    return picked.row;
  }

  // The row named (matched against each row's names), else the one picked. Fails for a name no row or several rows have.
  function pickRow(rows, name, names, how) {
    if (name === undefined) return pickName(rows, how);
    const found = rows.filter((r) => names(r).includes(name));
    if (found.length !== 1) fail(`${found.length ? 'more than one' : 'nothing'} named ${name}:\n${rows.map((r) => r.line).join('\n')}`, 2);
    return found[0];
  }

  // Each board's orchestrator, in the sidebar's word for it (../hub/home.mjs boardStatus), and how many tasks wait on the
  // owner, by route, from the needs a CLI may read with no sign-in; nothing while the hub doesn't answer.
  async function boardRows() {
    const { boardStatus } = await import('../hub/home.mjs');
    try {
      const r = await fetch(`http://127.0.0.1:${port}/_hub/needs.json`, { signal: AbortSignal.timeout(10_000) });
      const { sites } = await r.json();
      // A page's needs name no orchestrator.
      return new Map(Object.entries(sites).filter(([, needs]) => needs?.orchestrator !== undefined)
        .map(([route, needs]) => [route, { status: boardStatus(needs).word, count: needs.count }]));
    } catch { return new Map(); }
  }

  // pickName over sites [[route, title]], a row showing the title and, from a running hub, what a board's orchestrator is
  // doing and how many tasks wait on the owner. none: what fails with no site to pick. → the route, or null
  async function pickSite(sites, /** @type {any} */ { none, ...how }) {
    if (!sites.length) fail(none, 2);
    const shown = canPick() ? await boardRows() : new Map();
    const wide = Math.max(...sites.map(([, title]) => title.length));
    const rows = sites.map(([route, title]) => {
      const { status = '', count = 0 } = shown.get(route) ?? {};
      return { name: route, line: [title.padEnd(wide), status, count ? `${count} action needed` : ''].join('\t') };
    });
    return pickName(rows, { ...how, byName: true })?.name ?? null;
  }

  return { pickRow, pickSite };
}
