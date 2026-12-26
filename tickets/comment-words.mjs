// [Linear shows a task's messages, questions and prototypes, each as a comment of its own](../docs/adr/2026-12-26-0544-linear-shows-a-tasks-messages-each-as-a-comment-of-its-own.md)
// The words of kickflip's comments on a Linear issue, as Markdown. The hub posts with the owner's key, so Linear heads
// every comment with the owner's name: each one's own first line says who is speaking. A section folds between lines of +++.

const paragraphs = (...parts) => parts.filter(Boolean).join('\n\n');

// The first line of a comment by an agent or the orchestrator, by its name, or by kickflip itself with none.
const kickflipSays = (by) => ['🛹 **Kickflip**', by].filter(Boolean).join(' · ');
export const comment = (by, ...parts) => paragraphs(kickflipSays(by), ...parts);
// The owner's own, written on the board.
export const ownersComment = (name, text) => paragraphs(`💬 **${name}** · on the Kickflip board`, text);

// A line of +++ alone inside a fold would end it early.
const folded = (title, text) => `+++ ${title}\n${text.replace(/^\+{3,}[ \t]*$/gm, '\\$&')}\n+++`;

export const picturesIn = (pictures) => pictures.map(({ alt, url }) => `![${alt.replace(/[[\]]/g, '')}](${url})`).join('\n\n');
// A link to a page of the board's, which opens only on the owner's own network, or to one anywhere.
export const pageLink = ({ url, own }, name) => `[Open the page](${url})${own ? ` (opens only on ${name}'s own network)` : ''}`;

// A question's options, each on its line under the letter that answers it: a prototype's are its options' own.
const lettered = (q, picks) => q.options.map((o, i) => ({ ...o, letter: picks ? o.id : String.fromCharCode(65 + i) }));
const optionLines = (options) => options.map((o) => `- **${o.letter}.** ${o.label}${o.recommended ? ' *(recommended)*' : ''}`).join('\n');

// How question q (question-state.mjs ownerQuestion) ended: the owner's last answer, or the orchestrator's note as it
// closed it. '' while it is open.
export function outcomeOf(q, { name, picks }) {
  const answer = q.answers.at(-1);
  if (!answer) return q.state === 'resolved' ? `**Closed.** ${q.resolved}` : '';
  const pick = lettered(q, picks).find((o) => o.id === answer.choice);
  const chosen = pick ? `${pick.letter}. ${pick.label}` : answer.choice;
  const note = answer.note.trim() && answer.note.trim().replace(/^/gm, '> ');
  if (!chosen) return paragraphs('**Answered.**', note);
  return paragraphs(`**Answered: ${chosen}**`, note && `${name} added:`, note);
}

// Question q's comment: its context, pictures and options and how to answer, or once it has ended how, over the question
// folded as it was asked. picks: whether it picks an option of a prototype.
/** @param {any} q @param {{name: string, by: string, picks: boolean, pictures: {alt: string, url: string}[], link?: {url: string, own: boolean}}} with_ */
export function questionComment(q, { name, by, picks, pictures, link }) {
  const asked = [q.context, picturesIn(pictures), optionLines(lettered(q, picks))];
  const page = link && pageLink(link, name);
  const outcome = outcomeOf(q, { name, picks });
  if (outcome) return comment(by, `**${q.question}**`, outcome, folded('The question as it was asked', paragraphs(...asked, page)));
  return comment(by, `**${q.question}**`, ...asked, `Reply to this comment with a letter, or ${picks ? 'say what to change' : 'in your own words'}.`, page);
}

// A reader's report with its conclusion open and the rest folded: what comes before its second heading or, in a report
// with none, its first paragraph. Its title goes, and a heading inside a code block is code.
export function reportWords(markdown) {
  const lines = markdown.trim().replace(/^# .*\n+/, '').split('\n');
  let fenced = false;
  const outside = lines.map((line) => {
    const fence = /^\s*(```|~~~)/.test(line);
    if (fence) fenced = !fenced;
    return !fence && !fenced;
  });
  const next = (test) => lines.findIndex((line, i) => i > 0 && outside[i] && test(line));
  const heading = next((line) => /^#{1,3} /.test(line));
  const cut = heading > 0 ? heading : next((line) => !line.trim());
  if (cut < 0) return lines.join('\n');
  return paragraphs(lines.slice(0, cut).join('\n').trim(), folded('The rest of the report', lines.slice(cut).join('\n').trim()));
}
