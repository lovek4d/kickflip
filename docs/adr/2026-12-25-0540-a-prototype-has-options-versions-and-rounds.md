# A prototype has options, versions and rounds

Status: accepted (owner, lovek4d/kickflip#2040)

Amends the words of [a prototype of several takes asks which way you lean](2026-12-24-0815-a-prototype-of-several-takes-asks-which-way-you-lean.md), [a prototype shows the product, and picking is a layer on top](2026-12-22-1902-a-prototype-shows-the-product-and-picking-is-a-layer-on-top.md) and [the board serves every prototype from one template](2026-11-01-1448-the-board-serves-every-prototype-from-one-template.md). What they decided stays.

Amended by [A prototype's versions work as a visual's do](2026-12-31-0750-a-prototypes-versions-work-as-a-visuals-do.md): a list of prototypes that are no versions of each other is titled Prototypes.

## Context

A design in a prototype was a take in the code, the commands and the docs, and an option, a version or a take in what the owner read. Version also meant a redraw, for a shown prototype and for a visual, and round sometimes meant any one prototype. The owner asked for one meaning a word, and at Start: "align the code as well, take should become option etc".

## Decision

- **Option** is one of the designs to choose from. **Version** is a redraw of a design. **Round** is one set of options. No other word is used for any of them, and none of them for another.
- **The names follow the words**: the stored records' `options`, `prototype add --option`, the page's data, the CSS classes, what planners are told and the docs. `--take` is gone, not kept beside it.
- **Where a prototype's option meets a question's, the prototype's is named in full**, `prototypeOption`: in the pill, which switches the one and picks the other. `option` alone is the question's there. A question's option drawn as a diagram is a `drawn-option`.
- **A task's list of prototype pages is `pages`**, since it holds rounds and shown versions together. Its sheet is titled Rounds, Versions, or Rounds and versions, by what it lists.
- **The old records change over once**, by the `prototype-options` migration as each board starts, and no code reads both names. The same migration renames what a prototype's own files call on the board, the pill's arguments and the question boxes' class, since those files are pages the owner can still open. A file's own names stay as written.
- **`?variant=` stays**, so every link to an option still opens it.
- **What a device keeps of a prototype follows its files**: its pack lists `options` ([a device keeps the prototypes of active tasks](2026-12-25-1310-a-device-keeps-the-prototypes-of-active-tasks.md)), and is made again from the files the migration changed. A copy saved under the old names is dropped by its shape's number.
- **Dated decisions keep their words.** An ADR is a record of its day, and links name it by its title. The one on kept prototypes, which landed while this was built, says option, as its code does.

## Considered

- **Keep take in the code, and change only what is read**: the first plan. Prompts and refusals are read by agents, who write the owner's words from them, so the old word kept coming back.
- **Read both names in the records**: it needs no migration, but leaves two names for one field for good.
