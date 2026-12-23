# The questions sheet's head draws over its scrolling body

On a phone, a sheet's head can end between two device pixels, and the scrolling body below it then reaches one pixel up over the head's line, showing a sliver of the text scrolled behind the pinned Resolved band. iOS Safari in the simulator shows it at several fractions of a pixel.

## Decision

- The questions sheet's head draws above the body, the pinned band included, and paints one pixel of the panel's colour under its line.
- The title's and the close button's lines in a reader sheet's head are whole pixels, so the head's height is whole however the title wraps.

The cover is outside the scrolling body because the body clips what is inside it: a shadow cast upward by the pinned band (GH-1733) did not reach the row that shows.
