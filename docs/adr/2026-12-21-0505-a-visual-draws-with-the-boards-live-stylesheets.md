# A visual draws with the board's live stylesheets

Status: accepted, 2026-12-21 (#1777)

Amends [Visuals are visuals again, and Publish goes](2026-12-09-0341-visuals-are-visuals-again-and-publish-goes.md) and
[A visual is an HTML page, and a written answer is a thread message](2026-12-21-0227-a-visual-is-an-html-page-and-a-written-answer-is-a-thread-message.md).

## Context

The visual shell had its own colours and type, and told each agent to copy the board's rules a frame needs into that frame.
So a drawn card was one agent's copy of a card, a little different each time. Asked what the template should give agents
first, the owner picked "The board's own look".

## Decision

- **The shell links the board's sheets** (`board/visual-shell.html`): `colors.css`, the board's six in
  [their one order](2026-12-19-0545-the-boards-stylesheet-is-six-files-linked-in-one-order.md), then `sidebar.css`. The
  links are relative, `../../base.css`, from `visuals/<task>/` to the folder the board serves its sheets in, so a placed
  page reads the live files and the server versions them as it does any page's.
- **It carries the board's real markup to copy**: a task card in its lane, a thread, a card's button row and a sidebar
  row. `visual-shell.test.mjs` compares the card, the thread and the sidebar row with what the page's scripts draw, tag by
  tag and class by class, so a change to a card's markup fails until the sample follows.
- **The shell's own rules name only its own pieces.** None matches a bare element inside a frame, so board markup there
  looks as it does on the board. What the board pins to the screen, the sidebar and a sheet, sits in its frame.
- **A screen of another app goes in a declarative shadow root** (`<template shadowrootmode="open">`), since the board's
  sheets style bare buttons, links and fields.
- **The check serves the page as the board will** (`render-check.mjs checkVisualReads`): from `visuals/<folder>/`, sandboxed,
  over the board's own files. Opened as a file, its links to the sheets would find nothing. It now also refuses a page
  that names an image beside itself, which `visual add` never placed, or reads the browser's storage, which the sandbox
  forbids.
- **Findings call for a page only where they read better drawn**: numbers as a chart, a path as a flow, a before and after,
  a screen. Otherwise the agent's written answer in the thread is enough. `SKILL.md` says so, as the research brief does.

## Consequences

A visual changes when the board's CSS does: a page placed today shows tomorrow's borders. That is the intent. A page whose
class names the board drops loses their look, as [`style.css`](2026-12-19-0545-the-boards-stylesheet-is-six-files-linked-in-one-order.md)
keeps older pages from losing theirs; a sheet that is renamed needs the same care. Pages placed before this keep the CSS
they carry.

Ready-made charts, flows and example pairs are not part of the shell yet.
