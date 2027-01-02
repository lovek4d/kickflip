// The board commands that read the owner's words and answer in a task's thread: inbox read, reply and thread, the posts an
// agent makes of its own output (thread-posts.mjs), and item brief, the orchestrator's words to the task's next agent.
import { fillRefs, refLink } from '../shared/refs.mjs';
import { UsageError, questionWords, questionsWithRefs, readInput, readJSONInput, refsWith, titleWith } from './command-flags.mjs';
import { KEY, REF, on, path, value, words } from './command-record.mjs';
import { card, onCard, store } from './command-store.mjs';
import { readImages } from './message-images.mjs';
import { VISUAL_SHELL } from './design-rules.mjs';
import { visualCheck } from './page-check.mjs';
import { askedAfter, itemTopics, withQuestions } from './question-commands.mjs';

// How an agent writes a message, which each command that posts one says of its words (message-words.mjs agentMessage).
const MESSAGE = 'markdown, the answer first and in the open, 600 characters at most; its evidence, lists and steps go in sections that fold, each "+++ <title>", the detail, then +++, on lines of their own';
const posts = () => import('./thread-posts.mjs');
const ownWords = (f) => (f.who ?? 'claude') === 'claude';
// The tasks the --questions file asks on.
const askedOn = (site, _, f) => (f.questions === undefined ? [] : itemTopics(readJSONInput(f.questions)));

// [A bell pushes one summary each time its task goes idle](../docs/adr/2026-12-23-1015-a-bell-pushes-one-summary-each-time-its-task-goes-idle.md)
const SUMMARY = words("on a task whose bell is on, the owner's one notification once this leaves it to them or done: what they need to do, then what happened since the last one, one to three short sentences", {
  more: 'It is kept for the push and is no thread line. The command asks for it when it is left out; item summary writes it alone.',
});
const bellPass = () => import('./bell-pass.mjs');
// The task a reply or thread line named by id is on: the task itself, or the one its event is on.
const taskOf = async (site, id) => (id.includes('/') ? id : (await import('./topic.mjs')).cardOfEvent(site, id));
// The --summary is kept on the task named by id, with its refs written out, then post() writes the message: the message
// may leave the task idle at once, and a check between the two must find the summary there.
async function withSummary(site, id, f, refs, post) {
  const key = f.summary === undefined ? undefined : await taskOf(site, id);
  if (key?.includes('/')) await (await bellPass()).keepSummary(site, key, fillRefs(f.summary, refs));
  return post();
}
// What a message's said line adds about its task's bell: the ask for a summary left out, or that one had no bell to go to.
async function bellSaid(site, id, f) {
  const key = await taskOf(site, id);
  const belled = key?.includes('/') && await (await bellPass()).hasBell(site, key);
  if (f.summary !== undefined) return belled ? '' : '; the task has no bell, so its summary was not kept';
  return belled ? `; its bell is on: if this leaves it to the owner or done, write their notification with item summary ${key} --text "<what they need to do, then what happened since the last one>"` : '';
}

// The orchestrator's message on the task named by id, posted, answers what a stop gave back there (stopped-brief.mjs); one
// with --keep says it is still at work on it. → posted, with a line for each request that ended
async function answered(site, id, f, posted) {
  const key = f.keep || !site || id.startsWith('ask:') ? null : await taskOf(site, id);
  if (!key?.includes('/')) return posted;
  const ended = await (await import('./stopped-brief.mjs')).answerGivenBack(site, key);
  return ended.length ? { ...posted, lines: [...(posted?.lines ?? []), ...ended] } : posted;
}

// Posts the message on the task named by id with post(), and with --covered-by ends the task's requests another task
// meets. What refuses that is checked before the message is posted. → posted, with a line for what ended
async function covering(site, id, f, post) {
  if (f['covered-by'] === undefined) return post();
  const { coverOf, endCovered } = await import('./covered-requests.mjs');
  const key = await taskOf(site, id);
  const covered = await coverOf(site, key, f['covered-by']);
  const posted = await post();
  return { ...posted, lines: [...(posted?.lines ?? []), await endCovered(site, key, covered)] };
}
const COVERED_BY = value("the task that meets what the owner asked for here with Grill, Prototype or Visual, such as the one its drawing is on: ends every such request open on this task and links the two", {
  value: '<file>/<id>', more: "The orchestrator's alone. Refused on a task with no such request open. A question the request was tapped on reads open again.",
});

const QUESTIONS = { value: '<json>', more: 'Checked first, then the message is posted and the questions asked after it, so the thread reads message then questions.' };
// [An agent attaches images to its thread messages](../docs/adr/2026-12-25-2100-an-agent-attaches-images-to-its-thread-messages.md)
const IMAGE = path('an image the message shows, for a picture that speaks for itself; visual add is for a page', {
  list: true, more: "PNG, JPEG, GIF, WebP, AVIF or HEIC, 20 MB at most; repeat it for each. It opens large on a tap, and goes to no Slack thread or ticket.",
});

/** @type {Record<string, import('./command-record.mjs').Command>} */
export const THREAD_COMMANDS = {
  // docs/adr/2026-11-18-1300-requests-arrive-as-a-signal-and-inbox-read-hands-over-the-words.md
  'inbox read': {
    says: "Prints the owner's unread words, on the task or on every task, each with its sent time, age and event line, and stamps each picked up, so it reads thinking.",
    more: 'With a task it takes that task as your topic, so it reads thinking… until your line on it; with none it takes the first task it prints, unless you hold a topic already, and your answer there passes to the next one read. The watcher and the PostToolUse hook only signal the words ("new reply on <task>: inbox read <key>").',
    args: [{ ...KEY, optional: true }],
    needsSite: true,
    passes: () => true,
    run: async (site, [key]) => (await import('../bin/event-lines.mjs')).readInbox(site, key ?? null),
  },
  reply: {
    says: "Answers the owner: on an ask's event, or on the discussing task an ask became (<file>/<id>), where it goes in the thread and the task reads the owner's turn. A reply goes where the message it answers came from (Slack included), only for a message naming kickflip, and is refused on a task still in New.",
    helpHas: 'every rule',
    more: [
      'Takes --text or --file. A reply to an event is data/replies/<eventId>.md, markdown the board draws. A reply to an ask answers the task it became, as reply <file>/<id> does, and resolves that task\'s answered questions, noting "Acted on: replied". A reply to overnight-triage ends that triage.',
      "On a task, the answer goes in its thread and the task stays in its Todo conversation. It refuses a task sorted another way or that isn't one an ask became; a New task is refused until item triage sorts it. While a Slack message on the task is unanswered, it is refused and lists each unanswered message's id and source: answer one with reply <eventId>.",
      'As every command that changes a task, it is refused once while the owner did something there you haven\'t seen, such as a message, an edit of the ask, an answer, a tap or a block: the refusal says what and hands it to you, so a rerun goes through.',
    ].join(' '),
    args: [{ ...value("the ask's event id, or the task, <file>/<id>"), name: 'event', label: 'eventId|file/id', task: true }],
    flags: {
      text: words(`the reply, ${MESSAGE}`),
      file: path('the reply, markdown, in place of text'),
      image: IMAGE,
      title: words('retitles the discussing task the ask became'),
      implement: on("the reply leaves the owner's Start next: marks the task waiting on it", {
        more: 'Its Start goes orange and it reads Action needed until the next thing anyone says or does on the task: the owner, you, an agent, or a move to another phase or lane. Pass it again on your next line if the ask still stands.',
      }),
      close: on("the reply leaves only the owner's Done: marks the task waiting on it", {
        more: 'Its Done goes orange and it reads Action needed until the next thing anyone says or does on the task, as with --implement (thread <task> --close does the same).',
      }),
      questions: path("questions to ask after the message, a JSON file in question add's shape; refused beside implement or close", QUESTIONS),
      'no-reply': on('a Slack message handled with no words back (a thanks, or one naming no kickflip): ends its wait and posts nothing', {
        more: 'It goes on the event alone, with nothing else, once you have acted on the message. A reply that would post to Slack or Linear is refused for a message naming no kickflip (a Linear issue the mirror posts to excepted).',
      }),
      note: value('"<question id>: <answer>" for each note in the owner\'s answers it replies to; the first reply under a submission needs one per note', {
        value: '"<question id>: <answer>"', list: true,
        more: "Such a reply goes under their submission, ending its answer wait; each quotes that question's note above its answer, after the reply's text, and then --text and --file may be left out.",
      }),
      'allow-ref': value('a PR or ticket ref a Slack-bound reply may name though the task does not', {
        value: "'<ref>'", list: true,
        more: "A reply that posts to a Slack thread draws only on its task: it is refused when it names a PR or ticket (#n, owner/repo#n, a Linear id or either's URL) that isn't the task's ticket or PR, or named in its ask or thread. No flag lets a task key through.",
      }),
      'covered-by': COVERED_BY,
      summary: SUMMARY,
      keep: on('you go on working: the reply reads thinking… until your next one without it'),
      ref: REF,
    },
    writes: (site, [id]) => [id],
    names: askedOn,
    keepsStart: (f) => f.questions !== undefined,
    acts: (site, [id]) => (id.includes('/') ? [id] : []),
    said: async (site, [id], f, { asked, key }) => (f['no-reply'] ? `marked ${id} needing no reply on ${await card(site, key)}` : `${id.includes('/') ? `answered ${await card(site, id)}: the owner's turn; ${asked ? askedAfter(asked) : 'ask any open point with reply --questions <json>, not in prose'}` : `reply written to ${await store.eventCard(site, id)}${asked ? `; ${askedAfter(asked)}` : ''}`}${await bellSaid(site, id, f)}`),
    run: async (site, [id], f) => {
      if (f['no-reply']) {
        if (id.includes('/') || [f.text, f.file, f.image, f.title, f.questions, f.note, f['allow-ref'], f['covered-by'], f.summary, f.ref].some((v) => v !== undefined) || f.implement || f.close) throw new UsageError('reply <eventId> --no-reply marks a Slack message that needs no words and takes nothing else');
        return store.markNoReply(site, id);
      }
      // Notes' answers are words enough, so --note goes with neither.
      if ((f.text !== undefined && f.file !== undefined) || (f.text ?? f.file ?? f.note) === undefined) throw new UsageError('reply takes --text or --file');
      if (f.implement && f.close) throw new UsageError('reply takes --implement or --close, not both');
      // A reply to an event marks the task the event is on, once it is written.
      const mark = (f.implement || f.close) && !id.includes('/') ? await (await import('./reply-mark.mjs')).markOfReply(site, id, f) : null;
      if ((f.implement || f.close) && !id.includes('/') && !mark) throw new UsageError('reply --implement and --close mark a task: name it <file>/<id>, or an event on one');
      if (f.note && id.includes('/')) throw new UsageError('reply --note answers a note in the owner\'s answers: name their event, as the answer wait does');
      if (f['allow-ref'] && id.includes('/')) throw new UsageError('reply --allow-ref goes on a reply that posts to a Slack thread: name the Slack message\'s event');
      const notes = (f.note || []).map((n) => {
        const [, question, answer] = /^\s*([^:\s]+)\s*:\s*(\S[\s\S]*)$/.exec(n) || [];
        if (!question) throw new UsageError(`--note takes "<question id>: <answer>", not "${n}"`);
        return { question, answer };
      });
      const images = await readImages(f.image);
      const md = f.text ?? (f.file === undefined ? '' : readInput(f.file));
      await store.refuseUnborn(site, [md, ...notes.map((n) => n.answer)].join('\n\n'));
      const asked = f.questions === undefined ? undefined : readJSONInput(f.questions);
      const refs = refsWith(f, [md, f.title, f.summary, ...notes.map((n) => n.answer), ...questionWords(asked)]);
      const title = titleWith(f.title, refs);
      // A reply to an event is a markdown file, which may post to Slack or Linear, where its message came from: its
      // placeholders are written as links.
      const event = async () => (await import('./reply-to-event.mjs')).replyToEvent(site, id, fillRefs(md, refs, refLink), title, notes.map((n) => ({ ...n, answer: fillRefs(n.answer, refs, refLink) })), f['allow-ref'], images);
      const post = async () => {
        if (id.includes('/')) return store.answerCard(site, id, md, title, { implement: f.implement, close: f.close, refs, images });
        const written = await event();
        if (mark) await (await import('./reply-mark.mjs')).markAfterReply(site, mark);
        return written;
      };
      return covering(site, id, f, async () => answered(site, id, f, await withSummary(site, id, f, refs, () => withQuestions(site, f, questionsWithRefs(asked, refs), post, id.includes('/') ? id : undefined))));
    },
  },
  thread: {
    says: "Writes one line in the task's thread (ask:<eventId> in place of the key writes in an ask's). With implement or close it marks the task waiting on the owner's Start or Done; with script it offers a shell script for the owner to Run or Decline.",
    more: "The marks are reply's, for any ticket. Each line records who ran the command as its actor: the agent the board launched, or the orchestrator. The thread's unread mark carries the line; it pushes nothing by itself.",
    args: [KEY],
    flags: {
      text: words(`the line, ${MESSAGE}`),
      link: value('a url the line links', { value: '<url>' }),
      image: IMAGE,
      who: value("the author of a comment brought in with via; the owner's words go quoted in your own line, never in their name", { value: '<name>', more: 'Only a comment brought in takes it.' }),
      via: value('github, slack or linear: where a comment brought in was written', { value: 'github|slack|linear' }),
      implement: on("mark the task waiting on the owner's Start; refused on a task already staged, ready or past Todo"),
      close: on("mark the task waiting on the owner's Done"),
      questions: path("questions to ask after the line, a JSON file in question add's shape", { ...QUESTIONS, more: `${QUESTIONS.more} Refused beside --implement or --close.` }),
      script: path("a shell script the board server runs in the repo on the owner's Run; text says what it does and why you couldn't", {
        value: '<file>',
        more: 'The task gets a card with the whole script, "Runs on <host> as <user>", and Run (held) and Decline, and reads Action needed until the owner runs or declines it; a newer offer replaces it. It runs 10 minutes at most, and a script-result event brings back its exit code and output tail.',
      }),
      'covered-by': COVERED_BY,
      summary: SUMMARY,
      keep: on('you go on working: the line reads thinking… until your next one without it, while commands on other tasks go through', {
        more: "It says what you will do before a long read or run. An agent's start on the task, --keep on another task, item set --let-go and your turn's end stop it too.",
      }),
      ref: REF,
    },
    passes: (f) => !ownWords(f),
    keepsStart: (f) => f.questions !== undefined,
    writes: (site, [key], f) => (ownWords(f) ? [key] : []),
    names: askedOn,
    acts: (site, [key], f) => (ownWords(f) ? [key] : []),
    said: async (site, [key], f, { asked }) => `thread line on ${await card(site, key)}${asked ? `; ${askedAfter(asked)}` : ''}${ownWords(f) ? await bellSaid(site, key, f) : ''}`,
    run: async (site, [key], f) => {
      if (ownWords(f)) store.refuseLocalPaths([f.text], key);
      const images = await readImages(f.image);
      const asked = f.questions === undefined ? undefined : readJSONInput(f.questions);
      let refs = [];
      if (ownWords(f) && f.via === undefined) {
        await store.refuseUnborn(site, f.text);
        refs = refsWith(f, [f.text, f.summary, ...questionWords(asked)]);
        store.agentMessage(f.text, refs);
      } else {
        const own = ['ref', 'summary', 'covered-by'].find((name) => f[name] !== undefined);
        if (own) throw new UsageError(`--${own} goes with your own words; a comment brought in with --via stays as its author wrote it`);
      }
      const post = () => withSummary(site, key, f, refs, () => withQuestions(site, f, questionsWithRefs(asked, refs), () => store.appendMessage(site, key, { ...f, refs, images })));
      return ownWords(f) && f.via === undefined ? covering(site, key, f, async () => answered(site, key, f, await post())) : post();
    },
  },
  'visual add': {
    says: "Posts an .html page that draws its answer on the task's thread and prints its link; a written answer is a thread message, not a page. The page must read to its end at 390px and 1280px in headless Chrome (it scrolls, opens no modal, is no wider than the screen and throws nothing), else it is refused naming each fault.",
    more: 'Any agent may, on the task it works on. Yours answers the Visual requests open on the task. It is copied to public/visuals/<id>/<slug>.html, a new name each time. artifact add, its old name, is the same command.',
    args: [KEY],
    flags: { file: path(`the page (.html); with no design of its own, copy ${VISUAL_SHELL} and fill it as its opening comment says`, { required: true, value: '<page.html>' }), title: words('its title', { required: true }), replaces: value("the page on the task's thread this one is a new version of, which stays as an earlier version", { value: '<page>', more: "Its link as visual add printed it. A page's reader adds a version of its own first without it." }) },
    run: async (site, [key], f) => (await posts()).addVisual(site, key, f, visualCheck()),
  },
  'answer post': {
    says: "Posts the written answer, text or file, of a skill, researcher or reviewer still running from before each posted a report, on the task it runs on as one thread message under the agent's name.",
    args: [KEY],
    flags: { text: words('the answer, markdown'), file: path('the answer, markdown, in place of text', { value: '<answer.md>' }), ref: REF },
    run: async (site, [key], f) => {
      if ((f.text === undefined) === (f.file === undefined)) throw new UsageError('answer post needs --text <markdown> or --file <answer.md>');
      const answer = f.text ?? readInput(f.file);
      return (await posts()).postAnswer(site, key, { words: answer, refs: refsWith(f, [answer]) });
    },
  },
  'report post': {
    says: "Keeps the report of a reader, a skill, or a grill or prototype with nothing to ask, with its run and puts it in the thread of the task it runs on, whole when it fits a message, else as a link. Posted again, it replaces the report.",
    args: [KEY],
    flags: { file: path('the report, markdown', { required: true, value: '<report.md>' }) },
    run: async (site, [key], f) => {
      if (f.file === undefined) throw new UsageError('report post needs --file <report.md>');
      return (await posts()).postReport(site, key, readInput(f.file));
    },
  },
  'item brief': {
    says: "Writes the orchestrator's brief for the task's next agent of a kind, appended to its notes as \"Brief for <kind> round N\"; the board launches that agent from it alone. A grill or prototype brief on a Backlog task has it read discussing, and the owner isn't offered Start until its agent and question are done; past Todo its agent runs beside the build. A reader brief moves nothing: its agent answers a question or finds the faults in the plan or diff and gives one report, markdown or a page, as the task's work on a task filed for a reader, else beside it. A staged or ready task takes no brief: item set --phase discussing first.",
    more: "MCP only: the CLI refuses it, call the item_brief MCP tool. The report then waits on you: fold it into the notes, answer in the thread, fix or file the clear findings, ask about the rest. A reader changes nothing. One whose report is a page takes the Visual requests open on the task, and its page answers them; a prototype brief takes them over, being about how the product should look.",
    args: [KEY],
    flags: {
      kind: value('grill, prototype or reader', { required: true, value: 'grill|prototype|reader' }),
      file: path("the brief's draft: what is settled, what is open, what the round should cover and the files that matter; for a reader, the job and what its report holds", { required: true, value: '<draft.md>', more: "The round's cover is its questions, options, page or report." }),
      format: value('for a reader, its report as markdown, or as page, one HTML page it draws; markdown when left out', { value: 'markdown|page' }),
      model: value("sonnet or opus; left out, sonnet", { value: 'sonnet|opus', more: "It counts while Hub settings' Agents is Auto: a model fixed there wins." }),
      resume: value('an earlier run of that kind on the task to carry on, by its start: when the new work follows from what that run did, such as a change to its page', { value: '<run>', more: "The board names the runs that can resume when the brief is owed, and refuses a brief that takes neither this nor fresh while there are some. The run keeps its model and thinking level. A session that can't resume by the launch gets a fresh agent from the same brief." }),
      fresh: on("a new agent though an earlier one can resume: for a different thing, for new ideas, and always for a second opinion or a check of that agent's own work"),
      skills: value('for a reader, the skills it runs for the job, "<name>,<name>", each one of this board\'s', { value: '<name>,<name>' }),
    },
    writes: onCard,
    acts: onCard,
    run: (site, [key], f) => store.writeBrief(site, key, f),
  },
};
THREAD_COMMANDS['artifact add'] = THREAD_COMMANDS['visual add'];
