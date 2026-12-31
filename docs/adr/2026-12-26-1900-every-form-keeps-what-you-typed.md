# Every form keeps what you typed

Status: accepted (lovek4d/kickflip#2141). Amends [composer drafts live on the server](2026-11-18-1200-composer-drafts-live-on-the-server.md) (the hub keeps drafts again, a question's draft has files, and the store is `shared/drafts.mjs`) and [every choice is kept before it's confirmed](2026-12-26-0712-every-choice-is-kept-before-its-confirmed.md) (which it carries to the forms).

Amended by [Board Settings keeps unsaved edits as drafts, with Discard beside Save](2026-12-29-1300-board-settings-keeps-unsaved-edits-with-discard-beside-save.md): Discard also empties a form there, and a form still open once it is confirmed keeps what was typed since.

Amended by [a draft is kept on the device until its server answers](2026-12-31-1134-a-draft-is-kept-on-the-device-until-its-server-answers.md): a form's changes go by the sender every draft shares.

Closing a form lost what was in it: a task's Blocked until words, Change branch's pick, Rename board's name, Add build target's name, and every field of New board and New course. Hub settings' Reviewers asked before leaving, and then kept nothing. Files attached to a question were lost on a reload.

## Decision

- **A form's fields are one draft**, in the same store as a reply's and saved by the same rule: each field's newest change wins, by the device's clock. A form opens filled from its draft, and being filled is all that shows it is one.
- **Each task and each form holds its own.** The owner: "Keep values associated to each task individually, never one draft for all surfaces of a form". A form on a task is `form:<form>:item:<card key>` on its board, a board's own is `form:<form>` there, and New board, New course, Add reviewer and each reviewer's edit are the hub's.
- **Only confirming empties it, or emptying the field.** Cancel, × and a tap outside keep it. The change that confirms a form names its draft, and its sender empties the draft once the server has taken the change, after a reload too. A refused one stays in its form, with the reason.
- **The hub is one more site to the store**, its file `~/.claude/kickflip/data/drafts.json`. It takes forms' drafts alone. Pages no board answer reaches, such as Settings and New, ask with `GET <root>/api/drafts`.
- **A field changed here since the form opened isn't replaced** by another device's change. Every other field takes it at once.
- **A field that holds what is already saved is nothing to keep**: the board's own name, its own branch, or a reviewer's saved login.
- **A draft goes with what it belongs to.** A task's go when it is done or leaves the board, a reviewer's when they are removed, and a board's with the board's folder.
- **A secret is never kept.** A source link with a password or a token in it stays in its box alone.
- **New opens on the kind last typed in**, Board or Course, so what is kept is what shows.
- **Block empties the thread box only of the words it took.** Where the kept words filled the field, a reply half typed in the thread box stays there.
- **A question's files join its draft**, as a reply's do, once each is up.

## Limits

- A form's draft holds 20,000 characters in all, as every drafted box does, so its save as the page hides fits. A longer one stays in its box and isn't kept.
- Making a board or a course isn't sent again by itself, so its draft empties when the hub answers.

## Considered

- **One draft per form, whatever it is about.** A block's words for one task would fill the next task's.
- **Keeping forms in the browser.** What is typed on the phone wouldn't be on the Mac, and clearing site data would lose it.
- **A mark that says "draft".** The words in the field already say so.
