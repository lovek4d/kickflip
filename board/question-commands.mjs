// The board commands that ask the owner: questions on a task, and the prototypes a question's options draw.
import { BoardError } from './checks.mjs';
import { UsageError, questionWords, questionsWithRefs, readJSONInput, refsWith } from './command-flags.mjs';
import { KEY, REF, on, path, value, words } from './command-record.mjs';
import { card, store } from './command-store.mjs';
import { renderCheck } from './page-check.mjs';

const listed = (names = '') => names.split(',').filter(Boolean);
const plural = (list, word) => `${word}${list.length === 1 ? '' : 's'} ${list.join(', ')}`;
export const askedAfter = (asked) => `${plural(asked.map((q) => q.id), 'question')} asked after it`;
// The tasks the questions are on, an ask's own topic left out.
export const itemTopics = (questions) => [...new Set([questions].flat().map((q) => String(q?.topic || '')).filter((t) => t.startsWith('item:') && !t.startsWith('item:ask:')).map((t) => t.slice(5)))];

// docs/adr/2026-11-12-2330-a-reply-posts-its-questions-after-it-in-one-command.md: input, the --questions file as read
// (questionsWithRefs), is checked, post() writes the message, and input's questions go after it. A reply's task is
// their topic, the only one taken.
export async function withQuestions(site, f, input, post, task = undefined) {
  if (input === undefined) return post();
  if (f.implement || f.close) throw new BoardError('--questions asks open questions, so it takes no --implement or --close: the task is not waiting on that');
  if (task) {
    input = [input].flat().map((q) => (q?.topic === undefined ? { ...q, topic: `item:${task}` } : q));
    for (const q of input) {
      if (q?.topic === `item:${task}`) continue;
      const instead = typeof q?.topic === 'string' && q.topic.startsWith('item:')
        ? `for that task use: thread ${q.topic.slice(5)} --questions <file>`
        : 'for a declared topic use: question add --file <file>';
      throw new BoardError(`question ${q?.id ?? '?'}.topic ${JSON.stringify(q?.topic)}: reply ${task} --questions puts questions on item:${task} only; ${instead}`);
    }
  }
  await store.checkQuestions(site, input, renderCheck());
  const posted = await post();
  const added = await store.addQuestions(site, input, renderCheck());
  return { ...posted, lines: [...(posted?.lines || []), ...(added.lines || [])], asked: [input].flat(), staged: added.staged };
}

/** @type {import('./command-record.mjs').Arg} */
const QUESTION = { ...value("the question's id"), name: 'id' };
/** @type {import('./command-record.mjs').Arg} */
const TOPIC = { ...value("the prototype's topic"), name: 'topic' };

/** @type {Record<string, import('./command-record.mjs').Command>} */
export const QUESTION_COMMANDS = {
  'question add': {
    says: "Asks the owner one question or several, from a JSON file: {id, topic, question, options: [{id, label, recommended?, existing?, detail?}], context?, url?, no_page?, …}, topic item:<file>/<id> for a task's. A question stands alone, and one about changing today's behaviour has one option with existing: true. On a task with a visual or prototype, a question has a url or no_page: true.",
    helpHas: 'every field and refusal',
    more: [
      'An option also takes diagram? and practice?, and a question source?, urgent?, round_of?, reask_of?, ask?, suggested? and prototype_gate?.',
      "An ask's questions go on its task's topic. A question on a done task reopens it. A question posts as it is added, whoever adds it and whatever runs on its task. A question pushes nothing by itself: a task whose bell is on pushes once it waits on the owner alone, and a needs-you reminder pushes once.",
      'url is http(s), or a site page such as prototype-<topic>.html?q=<id>, stored as given. no_page: true says the question is about none of the task\'s pages; with neither it is refused, naming the newest page.',
      "recommended: true tags the recommendation. existing: true badges, in grey, the option that keeps today's behaviour unchanged; one per question at most. A question about changing behaviour that exists today includes one existing: true option, worded as what happens now.",
      'suggested: {option, task, answer, reason?} pre-checks the option the owner already chose on an earlier task, with a blue line above its description, Orchestrator choice: <reason>; give a reason, your own words for why. Without one the line reads Orchestrator choice: you answered this on <task>: "<answer>"; task is that task\'s ref, answer their words. {option, reason} alone pre-checks an option for that reason, such as a script the repo already has.',
      'diagram, with practice: rows of 1-4 boxes [[{text, tone?, to?}]], tone quiet|info|notice|danger|success, to the next row\'s box indexes (default all); practice: ["<line>", …].',
      "A prototype url's topic must be recorded (prototype add), the question's option ids a non-empty subset of the prototype's option keys, in their order and without repeats, and its file written; a hand-written prototype-*.html is refused. The questions sheet links the page with View prototypes. Each of the prototype's options is then loaded headlessly at 390px and 1280px, and the page switched through every option and back, and the question is refused, naming the option and width, if one throws, logs a console error, draws an empty stage or loses what was typed in a field the options share.",
      'On a task\'s topic, each other question answered and still waiting on Claude is resolved, noting "Followed by <new id>", and printed as "resolved: <old id>". Any other unresolved question on the same topic that links the same prototype is resolved, noting "Replaced by <new id>", and printed as "replaced: <old id>".',
      'round_of names the question on the same topic this is the next prototype round of; the question needs a prototype url and takes the next round number. It resolves nothing by itself: what an agent hands back ends the owner\'s request it was briefed for, and question resolve ends any other. reask_of names a resolved question on the same topic that the owner asked to ask again (reask-request): it resolves that one again, noting "Asked again as <new id>", printed as "resolved: <old id>".',
      'No question offers Start: an option with id implement, or labelled just "Start", is refused. Start is only the task\'s tap; end a round with thread <task> --implement.',
      'prototype_gate: true marks an older task\'s closing "Prototype round first?" question (options yes, no): once no question on the task is left open the task owes your prototype brief on yes, and your review of the answers on no. The answer stays on the task as its gates.prototype, so a regrill never asks it again.',
      "ask names a builder ask the session deferred on the item (builder defer): the question puts it to the owner, and while a task's only open questions are such, it stays in its lane, and reads Action needed only In Progress or In Review, as any open question does.",
    ].join(' '),
    flags: { file: path('the JSON file: one question or an array of them', { required: true, value: '<json>' }), ref: REF },
    writes: (site, _, f) => itemTopics(readJSONInput(f.file)),
    acts: (site, _, f) => itemTopics(readJSONInput(f.file)),
    said: async (site, _, f, { asked }) => {
      const topics = [...new Set(asked.map((q) => q.topic))];
      const where = topics.length !== 1 ? '' : ` on ${await card(site, topics[0].slice(5))}`;
      return `${plural(asked.map((q) => q.id), 'question')} added${where}`;
    },
    run: async (site, _, f) => {
      const read = readJSONInput(f.file);
      const input = questionsWithRefs(read, refsWith(f, questionWords(read)));
      return { ...(await store.addQuestions(site, input, renderCheck())), asked: [input].flat() };
    },
  },
  'question resolve': {
    says: "Resolves a question with a note; on a prototype question nobody answered, the note says why it is moot and ends the round. With close or implement, on a card's question, the note goes into its thread and the card waits on the owner's Done or Start.",
    more: 'A question already resolved, such as one an answer with a note and no option resolved, is left as it is. The note and the mark are one write, so no state between reads Start.',
    args: [QUESTION],
    flags: {
      note: words('why it is resolved', { required: true }),
      close: on("mark the card waiting on the owner's Done"),
      implement: on("mark the card waiting on the owner's Start"),
    },
    acts: (site, [id]) => store.questionCards(site, [id]),
    said: (site, [id]) => `question ${id} resolved`,
    run: (site, [id], f) => {
      if (f.implement && f.close) throw new UsageError('question resolve takes --implement or --close, not both');
      return store.resolveQuestion(site, id, f.note, { waitsOn: f.implement ? 'implement' : f.close ? 'close' : undefined });
    },
  },
  'question settle': {
    says: "Resolves a task's open question the board already answers, \"Settled by the orchestrator, answered in <answered-by>: <note>\", and writes the answer into the task's notes. Refuses the open prototype question, which is the owner's.",
    more: "On a staged task, as one whose block ended is staged again, it answers one of the task's questions again the same way, when what landed made its answer stale.",
    args: [QUESTION],
    flags: {
      'answered-by': value('what answers it: a task, a commit or a notes heading', { required: true, value: '<T-N|commit|notes heading>' }),
      note: words('the answer', { required: true }),
    },
    acts: (site, [id]) => store.questionCards(site, [id]),
    said: (site, [id]) => `question ${id} settled`,
    run: (site, [id], f) => store.settleQuestion(site, id, f.note, f['answered-by']),
  },
  'question move': {
    says: 'Merges open questions that ask one thing onto one task: the first moves there, the others resolve as its duplicates. Each block task is blocked by the one before it (the first by to).',
    more: 'The first takes the topic item:<task>; the others resolve "Duplicate of <task>\'s question <first id>". Each block task is also related to --to.',
    args: [{ ...value('the questions, "<id>,<id>,…", the one to keep first'), name: 'ids' }],
    flags: {
      to: value('the task they move to, <file>/<id>', { required: true, value: '<file>/<id>' }),
      block: value('tasks to chain after to, "<file>/<id>,…"', { value: '<file>/<id>,…' }),
    },
    names: async (site, [ids], f) => [...await store.questionCards(site, listed(ids)), f.to, ...listed(f.block)],
    said: (site, [ids], f) => `questions ${ids} merged onto ${f.to}`,
    run: (site, [ids], f) => store.moveQuestions(site, listed(ids), f.to, listed(f.block)),
  },
  'prototype add': {
    says: 'Records a prototype the board serves as prototype-<topic>.html: a title, its options in order, and the task it is for. Prints the one file to write, public/prototypes/<topic>/design.js, which draws every option, and its format.',
    more: 'It is kept in data/prototypes.json. The page is the board\'s one template, with the title, a back arrow to --card (else the board), the pill of options and a stage. board/public/prototype-kit.js lists kit.',
    args: [{ ...TOPIC, says: 'a-z, 0-9 and "-"' }],
    flags: {
      title: words("the page's title", { required: true }),
      option: value('each option as "<K>:<label>", K one capital letter, in order; the label never starts "A. "', { value: '<K>:<label>', required: true, list: true, more: 'The pill shows the label alone.' }),
      card: value('its task, <file>/<id>', { value: '<file>/<id>', more: 'It starts that task, which leaves Todo.' }),
      'board-scripts': on("the options call the board page's own scripts, BoardUI and HubUI, so the stage loads them: for a prototype of kickflip itself"),
    },
    names: (site, _, f) => (f.card === undefined ? [] : [f.card]),
    said: async (site, [topic], f) => `prototype ${topic} recorded${f.card ? ` for ${await card(site, f.card)}` : ''}`,
    run: (site, [topic], f) => store.addPrototype(site, { topic, title: f.title, card: f.card, options: f.option, boardScripts: f['board-scripts'] }),
  },
  'prototype show': {
    says: "Shows the task's recorded prototype of one option, once it renders in headless Chrome: a thread line linking prototype-<topic>.html, and a notes section naming its file as the design the build follows. Each show is a new line; a new version's replaces names the page of the task's earlier prototype it takes the place of as the design, and without it this is a prototype of its own. Several options go to the owner as a question instead.",
    args: [KEY],
    flags: {
      topic: value('the recorded prototype, of one option', { required: true, value: '<topic>' }),
      replaces: value("the page of the task's earlier prototype this one is a new version of, which stays as an earlier version", { value: '<page>', more: 'Its prototype-<topic>.html.' }),
    },
    run: (site, [key], f) => store.showPrototype(site, key, { topic: f.topic, replaces: f.replaces }, renderCheck()),
  },
  'prototype list': {
    says: 'One line per recorded prototype.',
    read: true,
    run: (site) => store.listPrototypes(site),
  },
  'prototype rm': {
    says: "Drops a prototype's record, keeping its option files; refuses while an open question links it.",
    args: [TOPIC],
    said: (site, [topic]) => `prototype ${topic} removed`,
    run: (site, [topic]) => store.removePrototype(site, topic),
  },
};
