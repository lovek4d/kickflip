# Every choice is kept before it's confirmed

Status: accepted (lovek4d/kickflip#2113). Amends [composer drafts live on the server](2026-11-18-1200-composer-drafts-live-on-the-server.md) (whose save wins, and what a draft can be) and [a prototype opens full screen from its pill](2026-12-26-0215-a-prototype-opens-full-screen-from-its-pill.md) (where the option a prototype showed is kept). Amended by [every form keeps what you typed](2026-12-26-1900-every-form-keeps-what-you-typed.md): each form's fields are a draft too. Amended by [a draft is kept on the device until its server answers](2026-12-31-1134-a-draft-is-kept-on-the-device-until-its-server-answers.md): a change made with no signal outlives a reload.

The prototype picker opened on its first design each time, whatever the owner had been looking at. The owner: "Prototype picker should retain last choice when reopened, make this a claude md rule as well: all choices are saved and synced even if not confirmed, within their own scope. Last client timestamp wins across multiple changes on different devices."

## Decision

- **The rule**, in AGENTS.md: every choice the owner makes is saved and synced as they make it, confirmed or not, in the scope of what it belongs to, and the newest change by the device's clock wins.
- **The newest change wins by field.** A save names the fields that changed and when, by the device's clock (`times` in `POST /api/drafts`). For each, the server keeps the newer of that and what it has, so a pick on one device and a note on another both stay, and an older change arriving late loses. It answers with the draft it kept, which the page takes.
- **A time ahead of the server's counts as the server's now**, so one wrong clock can't hold a draft for good.
- **A change is later than the one it was made over.** A device whose clock is behind stamps its change just past the one it had been shown, so its Send still empties a draft it had taken from another device.
- **`at` stays the server's time** of the last save that changed anything. Pages order what they hear by it, and never compare two devices' clocks themselves.
- **A box being typed in isn't replaced.** It takes the server's draft once it loses focus, if its own change lost. A change the server hasn't answered for isn't replaced either.
- **The picker opens on the design last shown**, on any device. It is a draft of its own, `shown:prototype-<topic>.html`, one per prototype page with or without a question, and never the question's pick: looking at B isn't picking B. It is written when the owner switches, or opens a link that names a design. The first design shown by default is no choice, and writes nothing.
- **An address that names a design wins**, and a design that is gone falls back to the first. A page drawn from the device's saved copy moves to the design another device showed once the server answers, unless the owner has switched by then. A picker already open stays where it is.
- **It is the one record of the option shown.** The reader sheet no longer keeps its own. A reload, and the way back from the full screen page, read this one: the tab keeps the designs last shown, and any pick or note the server hasn't answered for, with the board's place, so the page comes back right before the server answers and the save it was owed goes again.
- **A draft goes with what it belongs to**: a card, an open question, or a prototype page that a card or an open question still links.

## Outside the rule

- How a device shows the board: folds, open sheets, scroll and column widths.
- Secrets, such as a key typed in a form, which are never saved as a draft.
- A tap that acts at once, which has nothing unsent.

## Considered

- **The time on the whole draft.** A note typed on the phone would drop a pick made on the Mac a moment before.
- **Trusting the device's clock as it is.** A phone an hour ahead would win every change for an hour.
- **Keeping the design shown in the question's draft.** A prototype can be shown with no question, and a design looked at would sit one step from a pick.
