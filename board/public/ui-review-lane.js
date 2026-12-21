// The Auto Review lane on the board page: one card per incoming PR. Needs ui.js, ui-links.js, ui-progress-bar.js,
// ui-cards.js and ui-markdown.js.
(function () {
  const { esc, ago, counted, badge, matchesWords, linkText, refText, searchText, markHtml, LINK_ARROW } = globalThis.BoardUI;

  // docs/adr/2026-11-03-1731-each-board-reviews-incoming-prs-that-touch-its-work.md
  // The Auto Review lane: one card per incoming PR (board/auto-review.mjs reviewsOf), those held for the owner first,
  // in Action needed's orange, then reviewing, then posted. A tap opens the review text and the PR's links, and a review held for the owner offers Post it and Skip,
  // whose tap waits while the server records it (app-lanes.js). Older posted reviews are one line each under Posted earlier.
  const REVIEW_WORDS = { needs: 'action needed', reviewing: 'reviewing', posted: 'posted' };
  const REVIEW_DOTS = { needs: 'rv-needs', reviewing: 'progress', posted: 'done' };
  function reviewDetail(c, links) {
    const text = c.text ? `<div class="rv-review">${c.state === 'needs' ? '<p class="muted small">Draft, not posted.</p>' : ''}${globalThis.BoardUI.markdown(c.text, links)}</div>`
      : '<p class="muted small">Nothing posted yet. Right before posting, Claude reads the PR’s reviews again and adds only new points.</p>';
    const pages = `<div class="rv-links"><a href="${esc(c.url)}" target="_blank" rel="noopener">PR #${c.number} on GitHub ${LINK_ARROW}</a>${c.reviewUrl ? `<a href="${esc(c.reviewUrl)}" target="_blank" rel="noopener">The review on GitHub ${LINK_ARROW}</a>` : ''}</div>`;
    const acts = c.state === 'needs' ? `<div class="rv-acts"><button type="button" data-review-answer="post" data-review="${c.number}">Post it</button><button type="button" class="ghost" data-review-answer="skip" data-review="${c.number}">Skip</button></div>` : '';
    const failure = c.failure ? `<p class="rv-failure small">Couldn’t apply your answer: ${linkText(c.failure, links)}</p>` : '';
    return `<div class="rv-detail">${failure}${text}${pages}${acts}</div>`;
  }
  const reviewChipsOf = (c) => [badge('quiet', `from ${esc(c.author)}`), ...c.touches.map((t) => badge(c.state === 'needs' ? 'notice' : 'quiet', `touches ${esc(t.ref)}`)), c.asked ? badge('normal', 'asked you') : ''].join(' ');
  const reviewStatus = (c) => {
    const cls = `rv-word s-${c.state}`;
    if (c.state === 'posted') return `<span class="${cls}">${REVIEW_WORDS.posted}</span> · ${esc(ago(c.at))}`;
    return counted(cls, REVIEW_WORDS[c.state], c.at, c.state === 'reviewing' ? undefined : '');
  };
  const reviewTitle = (c, words, links) => `${badge('normal', `PR #${c.number}`)} ${markHtml(refText(c.title, links), words)}`;
  function reviewCard(c, open, words, links) {
    return `<details class="rv-card" data-review="${c.number}"${open ? ' open' : ''}><summary><span class="status ${REVIEW_DOTS[c.state]}"></span><div class="title-wrap">
      <div class="line1 title">${reviewTitle(c, words, links)}</div>
      <div class="line3 sub${c.state === 'reviewing' ? ' agent' : ''}">${reviewStatus(c)}</div>
      <div class="line2 meta">${reviewChipsOf(c)}</div></div></summary>${reviewDetail(c, links)}</details>`;
  }
  const reviewLine = (c, open, words, links) => `<details class="rv-line" data-review="${c.number}"${open ? ' open' : ''}><summary><div class="title">${reviewTitle(c, words, links)}</div>
    <div class="sub">${esc([c.author, c.state === 'posted' ? `posted ${ago(c.at)}` : 'not posted', c.open ? '' : 'closed'].filter(Boolean).join(' · '))}</div></summary>${reviewDetail(c, links)}</details>`;
  // reviews: the built board's reviews; open: {lane, earlier, cards: Set of open PR numbers}; links: ui-links.js
  // linkContext. words: the board search's, which keep the PRs holding every word in their title or number, count the
  // lane and its fold as x of y, and open them while they hold a match.
  const reviewMatches = (c, words, links) => matchesWords(words, [searchText(c.title, links),`PR #${c.number}`]);
  /**
   * @param {any} reviews
   * @param {{open?: any, words?: string[], links?: any}} [options]
   */
  function reviewLane(reviews, { open = {}, words = [], links = {} } = {}) {
    if (!reviews?.shown) return '';
    const keep = (list) => (words.length ? list.filter((c) => reviewMatches(c, words, links)) : list);
    const count = (shown, all) => (words.length ? `${shown.length} of ${all.length}` : `${all.length}`);
    const [cards, earlier] = [keep(reviews.cards), keep(reviews.earlier)];
    const needs = reviews.cards.filter((c) => c.state === 'needs').length;
    const shown = (n) => open.cards?.has(n);
    const fold = earlier.length ? `<details class="fold" data-fold="reviews-earlier"${open.earlier || words.length ? ' open' : ''}><summary><span class="lane-name">Posted earlier</span><span class="count">${count(earlier, reviews.earlier)}</span></summary>
      <div class="fold-list">${earlier.map((c) => reviewLine(c, shown(c.number), words, links)).join('')}</div></details>` : '';
    const waiting = reviews.waiting ? `${reviews.waiting} incoming PR${reviews.waiting === 1 ? '' : 's'} wait${reviews.waiting === 1 ? 's' : ''} until the board is idle.`
      : `No incoming PR touches this board’s work yet.${reviews.at ? ` Checked ${esc(reviews.repo)} ${ago(reviews.at)}.` : ''}`;
    const list = cards.length ? cards.map((c) => reviewCard(c, shown(c.number), words, links)).join('') : words.length ? '' : `<div class="empty">${waiting}</div>`;
    const lane = words.length && (cards.length || earlier.length) ? true : open.lane !== false;
    return `<details class="lane" data-lane="reviews"${lane ? ' open' : ''}><summary><span class="lane-name">Auto Review</span><span class="count">${count(cards, reviews.cards)}</span>${needs ? `<span class="lane-github"><span class="rv-held">${needs} action needed</span></span>` : ''}</summary>
      <div class="list">${list}${fold}</div></details>`;
  }

  Object.assign(globalThis.BoardUI, { reviewLane });
})();
