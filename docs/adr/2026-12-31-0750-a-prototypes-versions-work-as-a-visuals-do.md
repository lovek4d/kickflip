# A prototype's versions work as a visual's do

Status: accepted (owner, lovek4d/kickflip#2273)

Amends [a revised visual keeps its earlier versions](2026-12-24-2055-a-revised-visual-keeps-its-earlier-versions.md), [a prototype shows the product, and picking is a layer on top](2026-12-22-1902-a-prototype-shows-the-product-and-picking-is-a-layer-on-top.md) and [a prototype has options, versions and rounds](2026-12-25-0540-a-prototype-has-options-versions-and-rounds.md).

## Context

A version is a redraw of a design, whether a visual or a prototype, but each kind had its own way to have one. A visual's line stored `replaces`, the page before it, and the thread and the reader sheet drew its versions. A prototype's stored `follows`, a topic, and nothing drew it: each redraw looked like a new prototype. The owner asked for one way for both.

## Decision

- **One stored field.** Both lines store `replaces`, the link of the page before. `prototype show` takes `--replaces <page>`, and `--follows` is gone. The `prototype-replaces` migration changes the lines that have `follows` as each board starts, and no code reads both.
- **One check.** `replacedPage` (`board/checks.mjs`) refuses a page that isn't one of the task's of that kind, naming those that are. It takes a page with its query too, as a question links it.
- **One rule for which version a page is.** `BoardUI.pageVersions` (`board/public/ui-enums.js`) numbers the pages of either kind, for the thread's lines and for the pill, list and button of the reader sheet.
- **A prototype is a version only where `--replaces` says so.** One brief can ask for several prototypes, so two shown in one run are two. A page reader's second visual in one run still replaces its first.
- **A round is never numbered as a version.** It keeps its name and number, and a task with both lists them together. A version is counted among its own design's, so another prototype on the task changes no number. A list of prototypes none of which replaced another is titled Prototypes, since none is a version.
- **A version may replace a prototype that was only ever in a question.** That one has no line in the thread, so the new one is the first of its versions there and has no number until it is redrawn. The notes still say which it takes the place of.

## Considered

- **One module for both kinds of page.** How each is drawn and checked differs, option files on a stage against one HTML page, so a layer over both would only pass through.
- **Counting the replaced round as version 1.** The first line in the thread would read v2 with no v1 to be found, and a round of several options would be numbered as one design.
