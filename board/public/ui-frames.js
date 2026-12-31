// iOS paints a frame solid white until its page arrives, in dark mode too, whatever ground the frame has
// (docs/adr/2026-12-30-1758-a-frame-shows-once-its-page-has-loaded.md). So a frame is unseen (base.css
// iframe[data-loading]) over the ground behind it until then, and never unseen again: one moving on to another page
// keeps the old one up until the new one paints.
(function () {
  const showOnLoad = (frame) => {
    const shown = () => {
      // The blank page a frame with no src starts on isn't its page; one that can't be read is of another origin.
      try { if (frame.contentWindow.location.href === 'about:blank') return; } catch {}
      frame.removeAttribute('data-loading');
      frame.removeEventListener('load', shown);
    };
    frame.toggleAttribute('data-loading', true);
    frame.addEventListener('load', shown);
  };
  Object.assign(globalThis.BoardUI, { showOnLoad });
})();
