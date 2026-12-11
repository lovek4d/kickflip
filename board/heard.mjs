// docs/adr/2026-11-30-1651-cutoffs-are-decided-from-numbers-and-fired-by-a-trigger.md
// A promise that resolves once what stream gives from now on matches pattern: what a test's cutoff trigger waits on in a
// run's output (test-runs.mjs inGroup, scripts.mjs runScript).
export function heard(stream, pattern) {
  let text = '';
  return new Promise((resolve) => {
    const check = (data) => {
      text += data;
      if (pattern.test(text)) { stream.off('data', check); resolve(); }
    };
    stream.on('data', check);
  });
}
