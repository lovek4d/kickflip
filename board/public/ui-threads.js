// A card's thread: the orchestrator's lines (who claude, named Orchestrator), the board's status lines, its builders'
// asks, the owner's messages and their replies. Needs ui.js, ui-links.js, ui-enums.js and ui-markdown.js.
(function () {
  const { esc, escText, time, etaLine, replyBody, sentFiles, sendButton, linkText, refText, linkHtml, anyLink, mark, statusMark, cardRef, counted, badge, WORKING_DOT, AGENT_DOT, LINK_ARROW, builderTalkWords } = globalThis.BoardUI;
  const VIA = { slack: ' · Slack', github: ' · GitHub', linear: ' · Linear' };
  // A reply the hub copied from a task's Slack thread, or a Linear comment naming kickflip (domain.mjs slackOf), written
  // by someone other than the owner: its own grey tint, headed "<name> · via Slack" or "<name> · via Linear".
  const copied = (m) => m.who === 'love' && (m.via === 'slack' || m.via === 'linear') && Boolean(m.by);
  // docs/adr/2026-11-16-0830-a-builder-hands-back-with-a-summary-message.md: a builder's summary reads Builder, grey as
  // every voice that is neither the owner's nor the orchestrator's.
  const fromBuilder = (m) => m.kind === 'builder-summary';
  const isBuilderTalk = (m) => m.kind === 'builder-ask' || m.kind === 'builder-answer';
  // ui-markdown.js loads after this file, so markdown is looked up when a thread draws.
  // docs/adr/2026-11-28-2200-every-thread-message-and-new-strip-row-draws-as-markdown.md: every message's text, whoever
  // wrote it, draws as compact markdown, a single newline kept as a line break.
  const markdown = (src, links) => globalThis.BoardUI.markdown(src, links, { breaks: true });
  // A link to a card on this board (#selectedCard=<key>) or on another board (/<route>/#selectedCard=<key>, an ask's move), or ''.
  function cardLink(link) {
    if (!/^(?:\/[\w-]+\/)?#(?:selectedCard|item)=[^&]+/.test(link)) return '';
    return `<a href="${esc(link)}">Open the task →</a>`;
  }
  // A message's state comes from domain.mjs threadOf, or, for one the page hasn't sent yet, from app-threads.js's outbox
  // (sending or failed).
  const stateOf = (m) => m.state || (m.reply ? 'replied' : 'waiting');
  const icon = (body) => `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  const RETRY = icon('<path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15.5 6.2L3 16"/><path d="M3 21v-5h5"/>');
  const DISMISS = icon('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>');
  // docs/adr/2026-11-12-2030-a-thread-message-shows-at-once-and-the-browser-keeps-it-until-sent.md
  // An owner's message's footer: its time, then the tap it came from (m.status, such as "answers submitted"), then where
  // it is: sending… until the board has it, waking up while the orchestrator it wakes for isn't running (with-hub.mjs,
  // state starting), waiting… until Claude takes it up, thinking… while Claude works on it
  // (docs/adr/2026-11-04-2130-a-button-tap-is-a-status-line-or-a-message-footer.md). A send that failed reads not sent,
  // with Retry and X (app-threads.js [data-resend], [data-unsend]); one held while the board is out of reach reads
  // waiting for the host, and goes out on its own once it is back
  // (docs/adr/2026-11-16-1600-owner-taps-wait-for-the-host-in-the-outbox.md). A bare tap's status line reads the same after its
  // time (docs/adr/2026-11-14-0530-every-reply-box-tap-shows-its-line-at-once-and-retries-in-place.md).
  const PICK_UP = {
    sending: () => globalThis.BoardUI.grayPulse('sending…'),
    held: () => '<span class="held">waiting for the host</span>',
    starting: (m) => globalThis.BoardUI.wakingUp(m.ts),
    waiting: (m) => globalThis.BoardUI.grayPulse('waiting…', m.ts),
    working: (m) => counted('thinking', 'thinking…', m.since),
    failed: (m) => `<span class="not-sent">not sent</span>${sendAgain(m.sendId, 'Dismiss, its text back in the box')}`,
  };
  const sendAgain = (sendId, dismiss) => `<span class="send-again"><button type="button" class="ghost icon" data-resend="${esc(sendId)}" aria-label="Retry" title="Retry">${RETRY}</button><button type="button" class="ghost icon" data-unsend="${esc(sendId)}" aria-label="Dismiss" title="${esc(dismiss)}">${DISMISS}</button></span>`;
  // docs/adr/2026-11-18-2330-deleting-a-new-ask-reads-deleting-on-its-own-row.md
  // Where a New strip ask's Delete is (ui-cards.js newEntry): deleting…, waiting for the host, or not deleted with the
  // Delete's own Retry and X.
  const DELETING = {
    sending: () => '<span>deleting…</span>',
    held: PICK_UP.held,
    failed: (d) => `<span class="not-sent">not deleted</span>${sendAgain(d.sendId, 'Dismiss, the task stays')}`,
  };
  const deletingLine = (d) => DELETING[d.state](d);
  // Where an owner's message or a New strip row the page hasn't sent yet (ui-cards.js newEntry) is, by its state.
  const pickUp = (m) => PICK_UP[stateOf(m)]?.(m);
  // [The orchestrator's line on a longer job reads working… until its answer](../../docs/adr/2026-12-24-0246-the-orchestrators-line-on-a-longer-job-reads-working-until-its-answer.md)
  // The orchestrator's message that says what it goes on to do (message-state.mjs markKept's keptAt): a thread line of
  // its own, or the reply of that time to the owner's message carrying the mark.
  const goesOn = (m) => m.who === 'claude' && m.keptAt === m.ts && counted('working-now', 'working…', m.ts);
  // Every message's footer: its time, its own tags (via, Moved, Edited), the tap, for the owner's own message where it is,
  // and for the orchestrator's whether it is still at work.
  const msgFooter = (m, tags) => {
    const parts = [`<span>${esc(time(m.ts))}</span>`, ...tags.map((t) => `<span>${t}</span>`), m.status && `<span class="foot-status">${statusMark(m.status)}${esc(m.status)}</span>`, footed(m) && pickUp(m), goesOn(m)].filter(Boolean);
    return `<div class="reply muted small msg-foot">${parts.join('<span>·</span>')}</div>`;
  };
  // The owner's messages, the board's events and the outbox's, also show where they are in their footer.
  const footed = (m) => Boolean(m.eventId || m.sendId);
  // Each reply becomes Claude's own message at the time it was written, quoting the owner's message unless that sits
  // directly above it. A reply with no time follows its message. A reply to a Slack message, which posts to its Slack
  // thread, or to a Linear or GitHub issue comment, which posts on its issue, carries outside: slack, linear or github,
  // and to: who it answered, '' for the owner's own (docs/adr/2026-11-24-2300-every-slack-message-on-a-task-waits-on-a-reply.md,
  // docs/adr/2026-12-05-1458-comments-on-a-boards-linear-issues-reach-its-tasks.md).
  // docs/adr/2026-12-05-0220-a-waiting-message-draws-last-and-an-answered-one-above-its-answer.md
  // docs/adr/2026-12-21-1820-a-message-stays-in-the-thread-where-it-was-read.md
  // The order lines draw in, each keeping its own ts: an owner message the orchestrator hasn't picked up (a PICK_UP state
  // but working) is last, under everything; from then on, thinking or answered, it is where it was taken up (takenAtOf);
  // every other line is at its ts. Each line's place, a string that sorts in that order, is what the window's top edge is
  // kept as.
  // What waits on the orchestrator: the owner's message, or an external session's (domain.mjs threadOf's who).
  const waits = (m) => m.who === 'love' || m.who === 'external';
  const isUnseen = (m) => waits(m) && m.state !== 'working' && Object.hasOwn(PICK_UP, m.state);
  const repliesOf = (a) => (a.eventId && a.reply ? (a.replies?.length ? a.replies : [a.reply]) : []);
  // When the orchestrator started on a message (threadOf's placed, not the thinking count's since, which can be before the
  // message was sent), or its first reply when that came sooner. One with neither, such as a tap's line that starts a
  // wait (domain.mjs markWaitStarts), stays at its ts.
  const takenAtOf = (m) => String((waits(m) && [m.placed,...(m.answers || [m]).flatMap(repliesOf).map((r) => r.at)].filter(Boolean).map(String).sort()[0]) || m.ts);
  const LAST = '~';
  // A window's top edge as it is kept: a line drawn at its own time is that time alone, any other its whole place.
  const edgeOf = (place) => { const [at, ts] = place.split(' '); return at === ts ? at : place; };
  const placeOf = (edge) => (edge.includes(' ') ? edge : `${edge} ${edge}`);
  const withReplies = (msgs) => {
    // A folded submit's other answers each reply quoting their own block; a reply to its first answer is the whole
    // submission's (docs/adr/2026-12-04-2000-every-answer-submission-waits-on-the-orchestrators-reply-under-it.md).
    const out = msgs.flatMap((m, i) => {
      const own = { m, last: isUnseen(m), at: takenAtOf(m), i, part: 0 };
      return [own, ...(m.answers || [m]).flatMap((a) => repliesOf(a).map((reply, k) => ({ m: { ts: reply.at || m.ts, who: 'claude', kind: 'reply', reply, keptAt: m.keptAt, ...(Object.hasOwn(VIA, m.via) ? { outside: m.via, to: m.by || '' } : {}) }, of: m, whole: a.eventId === m.eventId, quoted: a.eventId === m.eventId ? m.text : a.text, later: k > 0, last: !reply.at && own.last, at: String(reply.at || own.at), i, part: 1 })))];
    });
    out.sort((a, b) => a.last - b.last || a.at.localeCompare(b.at) || a.i - b.i || a.part - b.part);
    return out.map(({ m, of, whole, quoted, later, last, at }, n) => ({ ...m, ...(of ? { quote: later || out[n - 1]?.m === of && whole ? '' : quoted || '' } : {}), place: `${last ? LAST : ''}${at} ${m.ts}` }));
  };
  // A request or board line's one tone, from its kind or command (hub-lines.mjs HUB_LINES, domain.mjs COMMAND_TONES); threads.css
  // colours its icon, words and link from this class alone. Grey and a kind with no tone take the line's own colour.
  const tone = (m) => (m.tone && m.tone !== 'grey' ? ` tone-${m.tone}` : '');
  // Every status line's shell: its classes, its mark and words (head), then " · " and its time, with `by` (byOf's html)
  // before the time and `after` behind it, so no kind can leave its time out
  // (docs/adr/2026-11-13-1959-every-status-line-shows-its-time-from-one-shell.md). A line with `rest` is a closed details
  // line whose summary is the shell's words and whose body is rest; `summary` is the summary's own attributes.
  // The words draw whole at any length ([A status line shows its full text](../../docs/adr/2026-12-22-1828-a-status-line-shows-its-full-text.md)).
  const statusLine = (cls, head, ts, { by, after, rest, summary = '', sendId } = /** @type {{by?: string, after?: string, rest?: string, summary?: string, sendId?: string}} */ ({})) => {
    const words = `${head} <span class="muted">· ${by ? `${by} · ` : ''}${esc(time(ts))}${after ? ` · ${after}` : ''}</span>`;
    return rest === undefined ? `<div class="msg status-line ${cls}"${sendId ? ` data-send="${esc(sendId)}"` : ''}>${words}</div>`
      : `<details class="msg status-line ${cls}"><summary${summary}>${words}</summary>${rest}</details>`;
  };
  // docs/adr/2026-12-07-2300-each-thread-line-names-who-acted.md: who acted on a line (domain.mjs threadOf's actedBy),
  // "by orchestrator", "by T-12 lander", in a status line's footer beside its own by, and in a message's only when an
  // agent's run wrote it (byRun) or it was relayed from where it was written (via). A line inside a run's row reads none:
  // the row names its run. A line older than the actor field has none.
  const actedBy = (m) => (m.actedBy ? `by ${m.actedBy}` : '');
  const byOf = (m, links, folded) => linkText([m.by, !folded && actedBy(m)].filter(Boolean).join(' · '), links);
  // A line's detail as its fold's body, or none, and the line draws unfolded: threadOf gives one only where it says more
  // than the words (hub-lines.mjs asDrawn).
  const faultFold = (m) => (m.detail ? `<pre class="fault-error">${esc(m.detail)}</pre>` : undefined);
  // [A message between agents shows its summary, and a status line's length is asked for, not enforced](../../docs/adr/2026-12-24-1230-a-message-between-agents-shows-its-summary-and-a-lines-length-is-asked-for.md)
  // The whole of a message between agents, the fold under the line that says its summary.
  const messageFold = (text, links) => `<div class="line-message md">${markdown(text, links)}</div>`;
  // A ticket line (hub-lines.mjs ticket-*) stored before refs, its ticket id in its words: that id links to its issue,
  // the rest reads as text. A ticket line with stored refs draws through linkText like any other line.
  const ticketLine = (m, links) => { const at = m.text.indexOf(m.ticket.id); return `${linkText(m.text.slice(0, at), links)}${anyLink(m.ticket.url, m.ticket.id)}${linkText(m.text.slice(at + m.ticket.id.length), links)}`; };
  const linked = (link, text) => `<a href="${esc(link)}">${text}</a>`;
  // [Every outgoing post of a task goes through one seam](../../docs/adr/2026-12-09-0855-every-outgoing-post-of-a-task-goes-through-one-seam.md):
  // a reply that went outside, {source, at, link?} (outside-posts.mjs recordPost), reads "Posted to Slack · 08:21 ↗",
  // linking the post.
  const postedTag = ({ source, at, link }) => {
    const words = `Posted to ${VIA[source].slice(3)} · ${esc(time(at))}`;
    return link ? linked(link, `${words} ↗`) : words;
  };
  // A questions-added line's words, as written, open the card's questions sheet (app-questions-sheet.js) from its first
  // question. It is a button, so the router never follows its questions link.
  const questionsLink = (m, links) => `<button type="button" class="link-text" data-questions="${esc(m.questions[0])}">${refText(m.text, links)}</button>`;

  // docs/adr/2026-11-14-2359-the-orchestrator-offers-a-script-and-the-owner-holds-run.md
  // A script offer under the orchestrator's message (domain.mjs threadOf's script): where it runs, the whole script, and
  // by its state Run, held to confirm, and Decline (app-threads.js); running with a link to its live log; finished, its
  // output folded; failed in red with its output's tail; declined; replaced by a newer offer; or ended by its task's close.
  const TAIL_LINES = 20;
  const seconds = (ms) => (ms == null ? '' : ` · ${(ms / 1000).toFixed(1)} s`);
  const logLink = (log, words) => (log ? `<a class="small" href="log.html?file=${encodeURIComponent(log)}">${words}</a>` : '');
  const linesOf = (output) => output.replace(/\n$/, '').split('\n');
  const SCRIPT_TAIL = {
    waiting: (s) => `<div class="script-actions"><button type="button" class="script-run resolves" data-script-run="${esc(s.id)}" data-sha="${esc(s.sha)}"><span class="hold-fill" aria-hidden="true"></span>Hold to run</button><button type="button" data-script-decline="${esc(s.id)}">Decline</button></div>
      <div class="small muted script-note">Nothing runs until you hold Run.</div>`,
    running: (s) => `<div class="script-status work">${counted('', `Running on ${s.host}…`, s.since)} ${logLink(s.log, 'Live output')}</div>`,
    finished: (s) => `<div class="script-status ok">✓ Finished · exit 0${seconds(s.ms)}</div>${s.output ? `<details class="script-fold"><summary>Output · ${linesOf(s.output).length} lines</summary><pre class="script-pre">${esc(s.output)}</pre></details>` : ''}${logLink(s.log, 'Full output')}`,
    failed: (s) => `<div class="script-status bad">✕ Failed · ${s.died ? 'its runner died' : `exit ${esc(s.exit)}`}${seconds(s.ms)}${s.timedOut ? ' · stopped at its time limit' : ''}</div>${s.output ? `<pre class="script-pre script-out">${esc(linesOf(s.output).slice(-TAIL_LINES).join('\n'))}</pre>` : ''}${logLink(s.log, 'Full output')}`,
    declined: () => '<div class="script-status mute">Declined · nothing ran</div>',
    replaced: () => '<div class="script-status mute">Replaced by a newer script · nothing ran</div>',
    closed: () => '<div class="script-status mute">Not run: task closed</div>',
  };
  const scriptCard = (s) => `<div class="script-offer ${esc(s.state)}" data-script="${esc(s.id)}">
      <div class="script-warn">⚠ Runs on ${esc(s.host)} as ${esc(s.user)}</div>
      <div class="small muted">Shell script · ${linesOf(s.body).length} lines</div><pre class="script-pre">${esc(s.body)}</pre>${SCRIPT_TAIL[s.state](s)}</div>`;
  // [The owner's confirmed tap sends a recommended reply](../../docs/adr/2026-12-14-1830-the-owners-confirmed-tap-sends-a-recommended-reply.md)
  // The orchestrator's recommended reply to a message (domain.mjs threadOf's recommend, with its state from
  // recommend-state.mjs) is private until the owner sends it: its footer's last part, by its state. Open's send and
  // failed's Retry carry what app-threads.js's confirm names and the words, which it sends unedited; both states offer
  // skip, which turns the reply down. Open's send ↗ is orange (cards.css .link-text.send-tap), Retry keeps the footer's colour.
  const sendTap = (r, m, words, retry = false) => `<button type="button" class="link-text${retry ? '' : ' send-tap'}" data-recommend-send="${esc(r.id)}"${retry ? ' data-retry=""' : ''} data-to="${esc(VIA[r.source].slice(3))}"${r.by ? ` data-by="${esc(r.by)}"` : ''} data-words="${esc(m.text)}">${words}</button>`;
  const dontSend = (r) => `<button type="button" class="link-text" data-recommend-dismiss="${esc(r.id)}">skip</button>`;
  const RECOMMEND_TAG = {
    open: (r, m) => `Private · ${sendTap(r, m, `send ${LINK_ARROW}`)} · ${dontSend(r)}`,
    sending: () => `Private · ${globalThis.BoardUI.grayPulse('sending…')}`,
    sent: (r) => `<a href="${esc(r.sent.url)}" target="_blank" rel="noopener">Sent to ${esc(VIA[r.source].slice(3))} ${LINK_ARROW}</a>`,
    failed: (r, m) => `Private · not sent · ${sendTap(r, m, 'Retry', true)} · ${dontSend(r)}`,
    gone: () => 'Private · not posted',
  };
  const recommendTag = (m) => RECOMMEND_TAG[m.recommend.state](m.recommend, m);
  // docs/adr/2026-12-23-0100-research-and-review-are-one-reader-agent.md
  // A past reviewer's findings, in threads from before the reader: one grey Reviewer message, its count and target, then each finding
  // ranked, severity badge, file:line and its sentence; the top three show and the rest fold under Show all.
  const SEVERITY_TONES = { high: 'danger', medium: 'notice', low: 'normal' };
  const TOP_FINDINGS = 3;
  const findingItem = (f, links) => `<li>${badge(SEVERITY_TONES[f.severity], esc(f.severity))}${f.at ? `<span class="finding-at">${esc(f.at)}</span>` : ''}<span class="finding-text">${linkText(f.text, links)}</span></li>`;
  const findingList = (list, links, start = 1) => `<ol class="findings"${start > 1 ? ` start="${start}"` : ''}>${list.map((f) => findingItem(f, links)).join('')}</ol>`;
  const reviewerMessage = (m, links) => {
    const top = m.findings.slice(0, TOP_FINDINGS);
    const rest = m.findings.slice(TOP_FINDINGS);
    return `<div class="msg reviewer"><div class="who">Reviewer</div><div class="body"><p>${linkText(m.text, links)}</p>${top.length ? findingList(top, links) : ''}${rest.length ? `<details class="findings-more"><summary>Show all ${m.findings.length}</summary>${findingList(rest, links, TOP_FINDINGS + 1)}</details>` : ''}</div>${msgFooter(m, [])}</div>`;
  };
  // [Each repo's test time limit adjusts itself](../../docs/adr/2026-12-22-0700-each-repos-test-time-limit-adjusts-itself.md)
  // Tests past their limit take the owner's Stop on their line until they end, when the line turns grey (domain.mjs threadOf).
  const testsOpen = (m) => m.line === 'tests-past-limit' && m.tone !== 'grey';
  const STOP_TESTS = '<button type="button" class="link-text" data-tests-stop>Stop</button>';
  // A line naming a card (domain.mjs namedLine): its words, then the card's reference as it stands (ui-links.js cardRef).
  const named = (m, links) => `${linkText(m.words, links)} ${cardRef(m.card, links, { ref: m.ref })}${linkText(m.after, links)}`;
  // A line with stored refs draws each {refN} in its words from them (ui-links.js storedRef).
  const line = (m, links, folded = false) => lineHtml(m, m.refs ? { ...links, stored: m.refs } : links, folded);
  const lineHtml = (m, links, folded) => (m.kind === 'reply'
    ? `<div class="msg claude reply-msg"><div class="who">Orchestrator</div>${m.quote ? `<blockquote class="quote">${linkText(m.quote, links)}</blockquote>` : ''}<div class="body${m.reply.md ? ' md' : ''}">${replyBody(m.reply, links)}</div>${msgFooter(m, m.outside === undefined ? [] : [m.reply.posted ? postedTag(m.reply.posted) : VIA[m.outside].slice(3), m.to && `to ${esc(m.to)}`].filter(Boolean))}</div>`
    // A run's row, whose first line may be any of its kinds (a resumed section's is the board's resume line).
    : m.folded ? runRow(m, links)
    : m.began ? startedLine(m, links)
    : m.kind === 'ask-link' ? statusLine('link', statusMark('ask-link') + named(m, links), m.ts)
    // docs/adr/2026-11-16-0514-prototypes-and-visuals-open-in-the-reader-sheet.md: the link is a card page, which the shell opens in the reader sheet. A reader's report opens there too (app-reader.js openRunNotes).
    : ['visual', 'prototype', 'report'].includes(m.kind) ? statusLine(`link ${m.kind}${m.earlier ? ' earlier' : ''}`,statusMark(m.kind) + linked(m.link, `${refText(m.text, links)} →`), m.ts, { by: byOf(m, links, folded) })
    // A request line's mark is its words' icon, or m.mark's for a line whose words vary; a Full person's names them.
    : m.request && m.card ? statusLine(`request${tone(m)}`, statusMark(m.mark) + named(m, links), m.ts, { by: byOf(m, links, folded) })
    // A bare tap's line, the outbox's or its event's, carries where it is after its time, as a message's footer does; the
    // board's own lines (a Block's, a bare Start's) have no state, as no session picks them up.
    : m.request ? statusLine(`request${tone(m)}`, statusMark(m.mark || m.text) + linkText(m.text, links), m.ts, { by: byOf(m, links, folded), after: m.state && PICK_UP[m.state]?.(m), sendId: m.sendId })
    // docs/adr/2026-11-09-1200-the-board-writes-status-lines-and-only-the-orchestrator-writes-messages.md: the board's
    // own line, its kind's mark and words, red for a fault. One that tells of an open wait on the orchestrator carries
    // where that stands (domain.mjs markWaitStarts).
    : m.kind === 'hub' && m.detail ? statusLine(`request hub fault-detail${tone(m)}`, statusMark(m.mark) + linkText(m.text, links), m.ts, { by: byOf(m, links, folded), after: PICK_UP[m.state]?.(m), rest: m.line === 'builder-told' ? messageFold(m.detail, links) : faultFold(m) })
    : m.kind === 'hub' ? statusLine(`request hub${tone(m)}`, statusMark(m.mark) + (m.card ? named(m, links) : m.line === 'questions-added' && m.link && m.questions?.length ? questionsLink(m, links) : m.link ? linked(m.link, refText(m.text, links)) : m.ticket && !m.refs ? ticketLine(m, links) : linkText(m.text, links)), m.ts, { by: byOf(m, links, folded), after: testsOpen(m) ? STOP_TESTS : PICK_UP[m.state]?.(m) })
    // A builder's question and its answer, in the look of the board's "Passed to the builder" line.
    : isBuilderTalk(m) ? statusLine(`request hub tone-orange${m.summary ? ' fault-detail' : ''}`, statusMark('Implementation requested') + linkText(builderTalkWords(m), links), m.ts, { by: byOf(m, links, folded), rest: m.summary && messageFold(m.text, links) })
    // docs/adr/2026-11-07-1400-a-card-stores-its-lane-and-facts-replace-statuses.md: a card's move between lanes.
    : m.kind === 'move' ? statusLine('request move', statusMark('move') + linkText(m.text, links), m.ts, { by: byOf(m, links, folded) })
    // docs/adr/2026-12-07-0430-auto-mode-denials-show-red-on-the-card.md: a run's denial is red with the fault mark, and
    // folds its detail, the whole call and reason.
    : m.kind === 'status' && m.fault ? statusLine(`builder-status fault${m.detail ? ' fault-detail' : ''}`, statusMark('Fault') + linkText(m.text, links), m.ts, { by: byOf(m, links, folded), rest: faultFold(m) })
    : m.kind === 'status' ? statusLine(`builder-status${m.planner ? ' planner' : ''}`, mark(folded ? '' : WORKING_DOT) + linkText(m.text, links), m.ts, { by: byOf(m, links, folded) })
    // A builder's judgment calls: their posted time, then whether the session verified them and when.
    : m.kind === 'calls' ? statusLine('calls', `${statusMark('judgment calls')}${linkText(m.text, links)}'s judgment calls · ${m.calls.length}`, m.ts, {
      after: m.verified ? `verified ${esc(time(m.verified.at))}` : ['working', 'waiting', 'starting'].includes(m.state) ? pickUp(m) : 'not verified yet',
      rest: `<ol>${m.calls.map((c) => `<li>${linkText(c, links)}</li>`).join('')}</ol>${m.verified?.note ? `<div class="small">Verified: ${linkText(m.verified.note, links)}</div>` : ''}`,
    })
    : m.kind === 'reviewer' ? reviewerMessage(m, links)
    : m.kind === 'agent' ? statusLine(`agent ${m.finished ? 'finished' : 'started'}${m.planner ? ' planner' : ''}`, mark(AGENT_DOT) + linkText(m.text, links), m.ts, { after: m.eta && esc(etaLine(m.eta)) }) : `<div class="msg ${copied(m) ? m.via : fromBuilder(m) ? 'builder' : m.who === 'love' ? 'love' : m.who === 'claude' ? 'claude' : 'other'}"${m.eventId ? ` data-event="${esc(m.eventId)}"` : m.sendId ? ` data-send="${esc(m.sendId)}"` : ''}>
        <div class="who">${copied(m) ? `${esc(m.by)} · via ${VIA[m.via].slice(3)}` : fromBuilder(m) ? 'Builder' : m.who === 'external' ? linkText(m.by, links) : m.who === 'love' ?(m.by ? esc(m.by) : 'You') : m.who === 'claude' ? (m.asked && m.by ? linkText(m.by, links) : 'Orchestrator') : esc(m.who)}</div>
        ${globalThis.BoardUI.clamped(`<div class="body${m.html ? '' : ' md'}">${m.html ? linkHtml(m.html, links) : markdown(m.text, links)}</div>`, 16)}${m.note ? `<blockquote class="quote">${linkText(m.note, links)}</blockquote>` : ''}${sentFiles(m.files, m.uploads)}${m.script ? scriptCard(m.script) : ''}
        ${m.link ? `<div class="small">${cardLink(m.link) || anyLink(m.link, m.link)}</div>` : ''}
        ${msgFooter(m, [m.recommend && recommendTag(m),!copied(m) && VIA[m.via]?.slice(3), (m.via || m.byRun) && linkText(actedBy(m), links), m.moved && 'Moved', m.edited && 'Edited'].filter(Boolean))}
      </div>`);

  // docs/adr/2026-12-07-1557-a-run-is-one-line-and-its-notes-open-in-the-reader-sheet.md
  // One agent run, its lines as threadOf gives them the same `run` (its started line, status lines, a past
  // reviewer's findings, its finished line and the board's planner-ended line): who ran it and where it is.
  // running while threadOf says so (its lines' running: its agent works or its land is under way); waiting once it ended
  // and the orchestrator owes its output an answer (threadOf's waiting); failed when it died (the planner-ended line);
  // else finished.
  const folds = (m) => m.run && (m.kind === 'status' || m.kind === 'agent' || m.kind === 'reviewer' || m.kind === 'hub');
  // [A resumed run opens a new row when other lines came between](../../docs/adr/2026-12-16-2330-a-resumed-run-opens-a-new-row-when-other-lines-came-between.md)
  // A run's row is its run and its section (threadOf's section, a resume's time), the first section having none.
  const rowKey = (m) => (m.section ? `${m.run} ${m.section}` : m.run);
  // A later section reads resumed and why (its first line's resume) under the agent of the run's first section; ended: a
  // later section of the run follows, so this one reads finished.
  function runSummary(lines, { agent, ended }) {
    const failed = lines.find((f) => f.line === 'planner-ended');
    // The line whose answer is owed, which the waiting count starts at.
    const end = failed ?? lines.findLast((f) => f.waiting);
    const first = lines[0];
    const state = failed ? 'failed' : ended ? 'finished' : first.running ? 'running' : end ? 'waiting' : 'finished';
    const newest = lines.at(-1);
    // Its subagents' tally, summed over the records whose lines fold into it (a lander's beside its build's), since when
    // the first still running started, else null.
    const subagents = lines.filter((f) => f.subagents).map((f) => f.subagents)
      .reduce((sum, s) => ({ count: (sum?.count || 0) + s.count, running: (sum?.running || 0) + s.running, failed: (sum?.failed || 0) + s.failed,
        since: [sum?.since, s.since].filter(Boolean).sort()[0] }), null);
    const section = first.section ?? null;
    return { run: first.run, section, why: section && first.resume.why, agent, planner: Boolean(first.planner), reviewer: Boolean(first.reviewer), skill: first.skill, lines, state, end, subagents,
      fault: Boolean(failed || newest.fault), tone: newest.tone && newest.tone !== 'grey' ? newest.tone : null };
  }
  // A thread's runs, each section of one its own, oldest first. A run of several sections gives each its part of the
  // run's one notes file, notes {from, to}: lines from where it resumed (its resume's notesFrom, 0 for the first) to
  // where the next that keeps a notes length resumed (null: the end), with toldFrom and toldTo the same of what it was
  // told, where those resumes keep it; null for a run of one section or a resume that keeps none.
  function runsOf(msgs) {
    const rows = new Map();
    for (const m of msgs) if (folds(m)) rows.set(rowKey(m), [...(rows.get(rowKey(m)) || []), m]);
    const sections = [...rows.values()];
    const startOf = (lines) => (lines[0].section ? lines[0].resume.notesFrom : 0);
    return sections.map((lines) => {
      const own = sections.filter((s) => s[0].run === lines[0].run);
      const later = own.slice(own.indexOf(lines) + 1);
      const from = startOf(lines);
      const next = later.find((s) => startOf(s) !== null);
      const part = () => ({ from, to: next ? startOf(next) : null, toldFrom: lines[0].section ? lines[0].resume.toldFrom : undefined, toldTo: next?.[0].resume.toldFrom });
      return { ...runSummary(lines, { agent: own[0][0].agent, ended: later.length > 0 }), notes: own.length > 1 && from !== null ? part() : null };
    });
  }
  // [An agent's notes show everything it was told](../../docs/adr/2026-12-24-0200-an-agents-notes-show-everything-it-was-told.md)
  // Who sent each thing a run is told, by its from (run-notes.mjs).
  const TOLD_BY = {
    brief: 'Brief', pause: 'The board: its pause cleared', ask: 'Its question to the orchestrator', orchestrator: 'The orchestrator', owner: 'The owner',
    notes: "The orchestrator added to the task's notes", land: 'The board: its land failed', check: 'The board: its check failed',
  };
  // An entry's heading: who sent it and when, and whether its agent has yet to read it. The brief that opens the notes is
  // headed Brief alone.
  const toldHeading = (e, first) => (first && e.from === 'brief' ? TOLD_BY.brief : `${TOLD_BY[e.from]} · ${time(e.at)}`) + (e.read ? '' : ' · not read yet');
  // A failed land's or check's message is a command's output, shown as it was written; the rest is prose. Each is drawn
  // apart from what is around it, so a fence one leaves open ends with it.
  const OUTPUT = ['land', 'check'];
  // A run's notes: md, its agent's log (null with none), with told, what it was told, each entry after as many of the
  // log's lines as it held when that was sent. part, as runsOf gives it, marks one row's. source: as written, not drawn.
  function runNotes(md, told, { part = null, links = null, source = false } = {}) {
    const lines = md === null ? [] : md.split('\n');
    const draw = (text) => (source ? esc(text) : globalThis.BoardUI.markdown(text, links));
    const drawEntry = (e, i) => {
      const heading = toldHeading(e, i === 0);
      if (source) return draw(`## ${heading}\n\n${e.text}\n\n`);
      return `<section class="told"><h2>${esc(heading)}</h2>${OUTPUT.includes(e.from) ? `<pre>${esc(e.text)}</pre>` : markdown(e.text, links)}</section>`;
    };
    // The log's lines from to to, with the entries first to last in their places. A log its agent has since shortened
    // holds its later entries at its end.
    const stretch = (from, to, first, last) => {
      const out = [];
      let at = from;
      const log = (end) => { if (end > at) out.push(draw(lines.slice(at, end).join('\n') + (source && end < lines.length ? '\n' : ''))); at = Math.max(at, end); };
      told.slice(first, last).forEach((e, i) => { log(Math.min(e.line, to)); out.push(drawEntry(e, first + i)); });
      log(to);
      return out.join('');
    };
    const end = lines.length;
    if (source) return `<pre class="reader-raw">${stretch(0, end, 0, told.length)}</pre>`;
    if (!part) return `<article class="plan reader-md">${stretch(0, end, 0, told.length)}</article>`;
    // A resume from before the board kept what a run is told finds its place by its lines.
    const byLine = (line) => { const i = told.findIndex((e) => e.line >= line); return i < 0 ? told.length : i; };
    const from = Math.min(part.from, end);
    const to = Math.min(part.to ?? end, end);
    const first = part.toldFrom ?? byLine(part.from);
    const last = part.toldTo ?? (part.to === null ? told.length : byLine(part.to));
    return `<article class="plan reader-md">${stretch(0, from, 0, first)}<div class="reader-resumed">${stretch(from, to, first, last)}</div>${stretch(to, end, last, told.length)}</article>`;
  }
  // [A running run's row is pinned to the bottom of its thread](../../docs/adr/2026-12-23-1735-a-running-runs-row-is-pinned-to-the-bottom-of-its-thread.md)
  // A run's row: "<agent> · <state> · notes · <time>", the whole line coloured by its newest line's tone, else its state
  // (threads.css .run-row), the state counted while it runs or waits, "notes" a link that opens the run's notes and
  // activity in the reader sheet (app-reader.js openRunNotes), and its newest line's time quiet. Its lines draw only
  // there.
  // docs/adr/2026-12-09-2046-a-runs-subagents-read-from-its-log.md: a run that started subagents counts them between
  // its agent and its state, and takes the higher colour of itself and them (AGENTS.md colour priority): a failed one
  // reads "subagent failed" in red, and one still running after the run ended reads running in orange, over a planner's
  // blue too.
  // A resumed row reads "<agent> · resumed · <why> · …", and its notes link names its section. A skill's reads "Running
  // /name" while it runs, as its card does.
  function runRow(m, links) {
    const run = m.folded;
    const kids = run.subagents;
    const kidsRun = Boolean(kids?.running) && run.state !== 'running';
    const word = kids?.failed && run.state !== 'failed' ? 'subagent failed' : kidsRun ? counted('run-count', 'running', kids.since, '')
      : run.state === 'running' ? counted('run-count', 'running', run.lines[0].ts, '') : run.state === 'waiting' ? counted('run-count', 'waiting', run.end.ts, '') : run.state;
    const fault = run.fault || Boolean(kids?.failed);
    const tone = kids?.running && run.tone !== 'red' ? 'orange' : run.tone;
    const classes = ['run-row', run.state, fault ? 'fault' : tone && `tone-${tone}`, !kids?.running && (run.planner ? 'planner' : run.reviewer && 'reviewer')].filter(Boolean).join(' ');
    const notes = `<a class="run-notes" href="notes.html?run=${esc(encodeURIComponent(run.run))}${run.section ? `&amp;section=${esc(encodeURIComponent(run.section))}` : ''}">notes</a>`;
    const count = kids ? `${kids.count} ${kids.count === 1 ? 'subagent' : 'subagents'} · ` : '';
    const words = run.skill && run.state === 'running' ? `${count}<span class="run-state">${counted('run-count', `Running /${run.skill}`, run.lines[0].ts, '')}</span>`
      : `${agentWords(run, links)} · ${count}<span class="run-state">${word}</span>`;
    return statusLine(classes, `${mark(run.state === 'running' || kidsRun ? WORKING_DOT : AGENT_DOT)}${words} · ${notes}`, run.lines.at(-1).ts);
  }
  const agentWords = (run, links) => `${linkText(run.agent, links)}${run.section ? ` · resumed · ${linkText(run.why, links)}` : ''}`;
  // Where a run, or a resumed section of one, began: quiet, and the same for good.
  function startedLine(m, links) {
    const run = m.began;
    return statusLine('run-started', `${mark(AGENT_DOT)}${agentWords(run, links)}${run.section ? '' : ' · started'}`, m.ts);
  }
  // A run's lines as its notes sheet draws them under its notes, a status line leaving its dot's place empty.
  const runLines = (lines, links) => lines.map((f) => line(f, links, true)).join('');
  // docs/adr/2026-12-09-2046-a-runs-subagents-read-from-its-log.md
  // A run's Activity as its reader sheet draws it (app-reader.js paintRun), from GET /api/run's steps and subagents
  // (run-read.mjs readRun): {chips, steps, count}. A run that started subagents is one timeline, each step tagged with its
  // lane, Main or the subagent's S<n> in start order coloured by its state, under chips, All, Main and each subagent by
  // its description, that narrow it to lane (all, main or a subagent's); a run with none reads untagged, with no chips.
  // Each step is its text, or the tool it called and that call's main argument; a subagent's start, by its description,
  // or its end, with its tokens, tool uses, time and hand-back. Each row has its step's time of day (ui-timed-lines.js);
  // a Codex run's steps have none.
  // A lane tag's colour by its subagent's state; Main, stopped and retried are grey.
  const LANE_TONES = { running: 'notice', done: 'ready', failed: 'danger' };
  function runActivity(steps, subagents, { lane = 'all', links = {} } = {}) {
    const lanes = new Map(subagents.map((s, i) => [s.lane, { n: `S${i + 1}`, state: s.state }]));
    const tag = (s) => {
      if (!lanes.size) return '';
      const sub = s.lane ? lanes.get(s.lane) : null;
      return sub ? `<span class="chip act-lane tone-${LANE_TONES[sub.state] || 'quiet'}">${sub.n}</span>` : '<span class="chip act-lane tone-quiet">Main</span>';
    };
    const tokens = (n) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
    const took = (ms) => `${Math.floor(ms / 60000)}m${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}s`;
    // A step's rows of timedLines, each at the step's time.
    const step = (s) => {
      const at = s.at ? Date.parse(s.at) : null;
      const row = (kind, html) => ({ at, html, cls: `act-step act-${kind}` });
      if (s.start !== undefined) return [row('sub', `${tag(s)}started <b>${linkText(s.start, links)}</b>`)];
      if (s.end !== undefined) return [row('sub', `${tag(s)}${s.end} · ${tokens(s.tokens)} tokens · ${s.tools} tool uses · ${took(s.ms)}`), ...(s.text ? [row('text', linkText(s.text, links))] : [])];
      if (s.tool === undefined) return [row('text', `${tag(s)}${linkText(s.text, links)}`)];
      return [row('tool', `${tag(s)}<b>${esc(s.tool)}</b>${s.arg ? ` <code>${esc(s.arg)}</code>` : ''}`)];
    };
    const shown = steps.filter((s) => lane === 'all' || (s.lane ?? 'main') === lane);
    const chip = (key, label) => `<button type="button" class="chip" data-reader="lane" data-lane="${esc(key)}" aria-pressed="${lane === key}">${label}</button>`;
    const chips = lanes.size ? `<div class="act-lanes">${chip('all', 'All')}${chip('main', 'Main')}${subagents.map((s) => chip(s.lane, `${lanes.get(s.lane).n} ${refText(s.description, links)}`)).join('')}</div>` : '';
    return { chips, steps: globalThis.BoardUI.timedLines(shown.flatMap(step), { mode: 'clockTime' }), count: shown.length };
  }
  // A thread's lines with each run (runsOf) folded to: its started line (began) at its first line's place, and its row
  // (folded). Once over, the row is at its newest line's place, and the started line is left out when the row would draw
  // right under it. A running run's row is apart, in live, in start order, to draw last. A run's other lines leave the
  // thread. → {lines, live}
  function foldStatus(all) {
    const starts = new Map();
    const ends = new Map();
    const live = [];
    for (const run of runsOf(all)) {
      const first = run.lines[0];
      starts.set(first, run);
      if (run.state === 'running') live.push({ ...first, folded: run });
      else ends.set(run.lines.at(-1), run);
    }
    const lines = all.flatMap((m) => (!folds(m) ? [m] : ends.has(m) ? [{ ...m, folded: ends.get(m) }] : starts.has(m) ? [{ ...m, began: starts.get(m) }] : []));
    return { lines: combineVersions(lines.filter((m, i) => !m.began || lines[i + 1]?.folded !== m.began)), live };
  }
  // [A revised visual keeps its earlier versions](../../docs/adr/2026-12-24-2055-a-revised-visual-keeps-its-earlier-versions.md)
  // A thread's visuals by link, each with every version of it, oldest first, {v, url, title, ts}: a line's replaces names
  // a version before it.
  function visualVersions(msgs) {
    const byLink = new Map();
    for (const m of msgs) {
      if (m.kind !== 'visual') continue;
      const versions = byLink.get(m.replaces) || [];
      versions.push({ v: versions.length + 1, url: m.link, title: m.text, ts: m.ts });
      byLink.set(m.link, versions);
    }
    return byLink;
  }
  // Versions with nothing drawn between them are one line, the newest's; one with a newer version further down is earlier.
  function combineVersions(lines) {
    const byLink = visualVersions(lines);
    const versionsOf = (m) => (m?.kind === 'visual' ? byLink.get(m.link) : undefined);
    return lines.filter((m, i) => !versionsOf(m) || versionsOf(m) !== versionsOf(lines[i + 1])).map((m) => {
      const versions = versionsOf(m);
      if (!versions || versions.length < 2) return m;
      const { v } = versions.find((x) => x.url === m.link);
      const earlier = v < versions.length;
      return { ...m, earlier, by: `v${v}${earlier ? ', earlier' : ''}` };
    });
  }

  const STEP = 3;
  const UNREAD_CAP = 10;
  // Every kind of system line; each leads with a mark, and a test renders each, so a new kind needs an entry in ui.js MARK_ICONS.
  const SYSTEM_KINDS = ['status', 'agent', 'calls', 'ask-link', 'visual', 'prototype', 'report', 'command', 'move', 'hub', 'builder-ask', 'builder-answer'];
  const { isMessage } = globalThis.BoardUI;
  // Only Claude's messages, an agent's answer, GitHub's messages, the board's fault lines and a questions-added line with
  // a question still open are unread, as on the badge (domain.mjs othersAt, ui-cards.js unreadCount).
  const unread = (m, seenAt) => Boolean(seenAt) && (m.fault || (m.line === 'questions-added' && m.open) || (isMessage(m) && (m.who === 'claude' || m.who === 'external' || m.kind === 'agent-answer' || m.via === 'github' || m.via === 'board'))) && String(m.ts) > seenAt;
  // The window opens from the oldest unread message, at most UNREAD_CAP messages back.
  function threadWindow(lines, { seenAt = null, more = 0, upto = null, from = null }) {
    const counted = lines.flatMap((m, i) => (isMessage(m) && (!upto || String(m.ts) <= upto) ? [i] : []));
    const firstUnread = lines.findIndex((m) => unread(m, seenAt));
    const unreadSpan = firstUnread < 0 ? 0 : counted.filter((i) => i >= firstUnread).length;
    const want = Math.max(STEP, Math.min(UNREAD_CAP, unreadSpan)) + STEP * more;
    // Once drawn, the top edge is `from` and Show more taps move it back, so a deleted message leaves a gap.
    const edge = from ? lines.findIndex((m) => m.place >= placeOf(from)) : -1;
    const before = counted.filter((i) => i < edge);
    const back = STEP * more;
    // An unread line that is no message, a fault's or a question's, is older than the messages counted from it, so the
    // window reaches back to it too.
    const oldest = counted.length > want ? counted[counted.length - want] : 0;
    const opened = firstUnread >= 0 && unreadSpan <= UNREAD_CAP ? Math.min(oldest, firstUnread) : oldest;
    const top = edge < 0 ? opened : back && before.length >= back ? before[before.length - back] : back ? 0 : edge;
    const hidden = lines.filter((m, i) => i < top && isMessage(m) && !waitingRun(m)).length;
    return { start: hidden ? top : 0, hidden };
  }
  // docs/adr/2026-12-04-2300-a-waiting-run-card-pins-only-when-show-more-would-hide-it.md
  // A Run card nobody has run or declined waits on the owner, so one whose place is before the window's start draws
  // above Show more, uncounted in it; every other draws in its place.
  const waitingRun = (m) => m.script?.state === 'waiting';
  // The edge of the oldest line the window draws, null when it hides none: the open card's `from`. A message drawn
  // last moves up once picked up or answered, so a window opening at one is kept as everything after the line above those.
  function threadFrom(msgs, view) {
    const { lines } = foldStatus(withReplies(msgs));
    const { start } = threadWindow(lines, view);
    if (!start) return null;
    if (!lines[start].place.startsWith(LAST)) return edgeOf(lines[start].place);
    const above = lines.slice(0, start).findLast((m) => !m.place.startsWith(LAST));
    return above ? `${above.place}\0` : null;
  }
  const moreButton = (hidden) => `<button type="button" class="thread-more" data-thread-more>Show more <span class="n">· ${hidden} previous message${hidden === 1 ? '' : 's'}</span></button>`;

  // links: the thread's ui-links.js linkContext. view: {seenAt, more,
  // upto}, the card's seen mark from before it opened, its Show more taps and its newest line's ts when it first drew,
  // draws the open card's window, so lines after `upto` add below without hiding older ones; null draws every line. named
  // gives each line its data-line.
  function threadMessages(msgs, links = {}, view = null) {
    if (!msgs.length) return '<div class="muted small">No messages here yet.</div>';
    const { lines, live } = foldStatus(withReplies(msgs));
    const { start, hidden } = view ? threadWindow(lines, view) : { start: 0, hidden: 0 };
    const pinned = lines.slice(0, start).filter(waitingRun);
    const shown = lines.slice(start);
    if (start && shown[0]?.kind === 'reply' && !shown[0].quote) shown[0] = { ...shown[0], quote: lines[start - 1].text || '' };
    // With view.named the lines carry data-line, a name from stored fields that stays through repaints, which the page
    // finds the line under the mouse again by (app-core.js hovered).
    const nameOf = (m) => (m.folded ? `row ${rowKey(m)}` : m.began ? `began ${rowKey(m)}` : `${m.kind || m.who} ${m.ts}`);
    const named = (m) => (view?.named ? line(m, links).replace(/^<\w+ class="[^"]*"/, (open) => `${open} data-line="${esc(nameOf(m))}"`) : line(m, links));
    // An unread line is watched by the page (app-threads.js watchUnread) by its time, which it reads as read once shown.
    const drawn = (m) => (view && unread(m, view.seenAt) ? `<div data-unread="${esc(m.ts)}">${named(m)}</div>` : named(m));
    return pinned.map(named).join('') + (hidden ? moreButton(hidden) : '') + shown.map(drawn).join('') + live.map(named).join('');
  }

  // The times of every unread line of a thread, drawn or not, oldest first: a line above the window is a gap in readMark
  // until Show more draws it and it shows.
  const unreadStamps = (msgs, seenAt) => foldStatus(withReplies(msgs)).lines.filter((m) => unread(m, seenAt)).map((m) => String(m.ts)).sort();
  // The read mark of a thread: the newest of the unread lines' times (oldest first) such that it and every older one
  // has shown, null while the oldest hasn't.
  function readMark(stamps, shown) {
    const gap = stamps.findIndex((ts) => !shown.has(ts));
    return (gap < 0 ? stamps[stamps.length - 1] : stamps[gap - 1]) ?? null;
  }
  // The lines that have shown: those already shown, and those in view now while the page is visible and the owner not away.
  const shownNow = (shown, inView, { visible, away }) => new Set(visible && !away ? [...shown, ...inView] : shown);

  // docs/adr/2026-11-05-1918-done-shows-only-in-in-review-beside-reply.md
  // An In Review card's Done, the second of its thread box's pair after Reply, on ⌥↵. It confirms and sends card-done
  // (app-cards.js); the board applies it before the session follows up
  // (docs/adr/2026-11-02-0009-the-board-applies-the-owners-hold-resume-and-done-at-once.md).
  // Primary while the card's action is its close (docs/adr/2026-11-28-2345-a-done-wait-is-a-close-action.md).
  const doneTone = (it) => (globalThis.BoardUI.resolvedByOf(it.action) === globalThis.BoardUI.BUTTON.done ? 'closes' : '');
  function doneButton(it) {
    const tone = doneTone(it);
    return sendButton('Done', 1, `${tone ? ` class="${tone}"` : ''} data-confirm="finish" data-key="${esc(it.key)}"${it.sending?.includes('finish') ? globalThis.BoardUI.SENDING : ''}`);
  }

  Object.assign(globalThis.BoardUI, { runsOf, visualVersions, runNotes, runLines, runActivity, DISMISS, pickUp, deletingLine, sendAgain, threadMessages, threadFrom, readMark, shownNow, unreadStamps, withReplies, doneButton, doneTone, SYSTEM_KINDS });
})();
