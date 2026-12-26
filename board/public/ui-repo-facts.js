// [Each repo's test time limit adjusts itself](../../docs/adr/2026-12-22-0700-each-repos-test-time-limit-adjusts-itself.md)
// The read-only lines under the repo row in Board settings (view-settings.js), one a fact, from hub/repo-facts.mjs. An
// answer saved before it carried facts draws none.
(() => {
  const { esc, time, linkContext, linkText } = globalThis.BoardUI;
  // The orchestrator's reason, the tasks it names linked on the board it was given on, or as written once that is gone.
  const reasonOf = ({ reason, tasks }) => linkText(reason, tasks && linkContext(tasks.items, tasks.key, { base: tasks.base }));
  const WHY = {
    raised: (c) => `up from ${c.from} min at ${esc(time(c.at))}, a ${esc(c.length)} run being normal: ${reasonOf(c)}`,
    lowered: (c) => `down from ${c.from} min at ${esc(time(c.at))}, no run being near it`,
    moved: (c) => `from a board’s old setting at ${esc(time(c.at))}`,
  };
  const limitWords = ({ minutes, runs, longest, changed }) => [
    `${minutes} min`,
    runs ? (runs === 1 ? `the last passing run took ${esc(longest)}` : `longest of the last ${runs} passing runs ${esc(longest)}`) : 'no passing run yet',
    changed && WHY[changed.why](changed),
  ].filter(Boolean).join(' · ');
  const endWords = ({ ok, at, href, error }) => {
    const words = `${ok ? 'passed' : error ? 'couldn’t run' : 'failed'}${at ? ` ${esc(time(at))}` : ''}`;
    if (ok) return words;
    return `<span class="bad">${href ? `<a href="${esc(href)}">${words}</a>` : words}${error ? `: ${esc(error)}` : ''}</span>`;
  };
  const lines = ({ folder, boards, branch, limits, main, nightly }) => [
    folder && ['Folder', esc(folder)],
    boards.length > 1 && ['Boards', boards.map((route) => `/${esc(route)}`).join(', ')],
    ['Merge test time limit', limitWords(limits.land)],
    ['Nightly test time limit', limitWords(limits.nightly)],
    main && [`Last tests on ${esc(branch)}`, endWords(main)],
    nightly && ['Last nightly', endWords(nightly)],
  ].filter(Boolean).map(([name, words]) => `<p class="small repo-fact"><span class="muted">${name}</span> ${words}</p>`).join('')
    + (boards.length > 1 ? '<p class="muted small repo-fact">The same on every board of this repo.</p>' : '');
  const repoFacts = (facts) => (facts ? lines(facts) : '');
  Object.assign(globalThis.BoardUI, { repoFacts });
})();
