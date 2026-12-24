# The prototype viewer's Picked button sends a note for the pick

Superseded by [the prototype selector is a pill you can drag](2026-12-24-1205-the-prototype-selector-is-a-pill-you-can-drag.md).

## Context

On the take already picked, the viewer showed a plain "Picked" badge. The note box above the bar stayed, but nothing sent a note typed there.

## Decision

"Picked" is a button in the same green. Its click, or ⌘/Ctrl+Enter in the note, drafts that option with the note for the question and goes back to it, whose Send sends it, as "Choose this" does. With no note typed and none drafted, it only goes back. A drafted note emptied in the box is drafted empty, so Send doesn't send words the owner removed.

On a locked question, resolved or waiting on a requested prototype, "Picked" stays a badge: that question takes no note.
