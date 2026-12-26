// docs/adr/2026-12-25-1930-a-stuck-test-page-says-why-and-the-heavy-line-holds-the-mac-awake.md
// The wait a browser test makes inside its page. It ends by time, well inside the 60 s a DevTools call has
// (chrome.mjs), so a wait that never comes true fails the test's own assertion instead of reading as a Chrome that did
// not answer, however slowly the host draws.
const WAIT_MS = 30000;

// An expression: nothing on the page is sliding. A spinner's turn has no end to wait for.
export const STILL = `document.getAnimations().every((a) => a.playState !== 'running' || a.effect.getComputedTiming().endTime === Infinity)`;

// → a promise, as the page's JavaScript, of found's value in the first frame it is truthy, or after ms, frames or none,
// of otherwise's value as it stands then. It rejects as soon as either throws.
export const untilInPage = (found, otherwise = 'null', ms = WAIT_MS) => `new Promise((ok, no) => {
  let over = false;
  const end = (answer) => { over = true; clearTimeout(timer); try { ok(answer()); } catch (e) { no(e); } };
  const timer = setTimeout(() => end(() => (${otherwise})), ${ms});
  const look = () => {
    if (over) return;
    try { const value = (${found}); if (value) end(() => value); else requestAnimationFrame(look); } catch (e) { over = true; clearTimeout(timer); no(e); }
  };
  look();
})`;
