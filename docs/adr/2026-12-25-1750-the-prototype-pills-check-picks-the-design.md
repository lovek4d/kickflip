# The prototype pill's check picks the design

Status: accepted (lovek4d/kickflip#2116). Supersedes in part [the prototype selector is a pill you can drag](2026-12-24-1205-the-prototype-selector-is-a-pill-you-can-drag.md) (the heart, the marked letter, the pencil's colour and what the check does) and [a prototype of several takes asks which way you lean](2026-12-24-0815-a-prototype-of-several-takes-asks-which-way-you-lean.md) (the viewer's button).

Liking a design took a tap on the heart and a second on the check, which only went back to the question. The owner: "Drop the prototype heart, the check will select + save note, and close the modal. Check can be green for the selected one, and a green check in place of the heart on the selector as well. Keep the separator".

## Decision

- **No heart.** The pill's tools are the pencil, the separator and the check.
- **The check picks the design on screen**, saves the draft with its note and goes back to the question. Nothing is sent: the question's Send sends the pick and note. It never toggles, so a tap on the design already picked keeps it; a pick is cleared in the question.
- **The pick reads in green**, the palette's `--color-success`: the check on the picked design, and a small check on that design's letter while another shows. A pick filled in from the last answer or the overnight triage shows the same before any tap.
- **Leaving any other way picks nothing** and keeps the note, so a note alone is still an answer: the ✕, and ⌘/Ctrl+Enter, or Enter with a keyboard, in the note.
- **A sent question's check only goes back**, on any design, and is green on what was sent.
- **A design the question doesn't offer** has the check off.
- The pencil keeps the accent blue while the note has words.
