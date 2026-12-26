# Done starts shut on each load

"This may be opinionated, but collapse done entirely on reload?" (owner, 12/25, lovek4d/kickflip#2097). Done is looked up
now and then, and a load returns the owner to what is still going. Amends
[A reload closes Done tasks and keeps open sheets](2026-12-25-1110-a-reload-closes-done-tasks-and-keeps-open-sheets.md)
and [A reload keeps the open cards and the place](2026-12-24-0900-a-reload-keeps-the-open-cards-and-the-place.md).

- **Every load starts it shut**: a reload, a new tab, the app opened anew, and iOS loading again a page it dropped. An
  opening lasts until the next one.
- **A switch of boards isn't a load**, so each board keeps its Done as the owner left it, its Show more taps included.
  A load starts those over too.
- **The other lanes** keep their open or shut state on the device. A device's stored open Done is neither read nor
  written.
- **What opens Done** is as before: a link or a push to a task in it, a search, a tag or a Linked chain, and a tap on Done
  in the right pane.
- **A place kept from inside Done** has no card to go back to. With no saved card shown in its lane, the page lands on
  Done's title, as high as the page goes.
