---
status: accepted
---

# Where the view starts is read in client rects' measure

With a phone's keyboard up, an iPhone slides the view down the page to show a tapped field. WebKit measures
`getBoundingClientRect` from the top of what is in view, while `visualViewport.offsetTop` is measured from the layout
viewport, the box fixed elements hang on ([WebKit bug 170981](https://bugs.webkit.org/show_bug.cgi?id=170981)). Chrome
measures both from the layout viewport. Code that compared a rectangle with `offsetTop` counted the slide twice on an
iPhone: a sheet refused every pull from its content, and a prototype's pill went behind the keyboard. It was seen in
Safari on a simulated iPhone (iOS 26.0), and the tests, run in Chrome, passed.

## Decision

- Whatever compares a client rectangle with the view takes the view's corner from `BoardUI.viewCorner(win)`
  (`board/public/ui.js`): `visualViewport.pageTop - scrollY`, and the same across. It is the slide in Chrome and 0 on an
  iPhone, with no check for which browser it is.
- A fixed box's `top` and `left` are in the layout viewport's measure, not the rectangles'. A popup adds
  `offsetTop - viewCorner.top` to what it worked out in rectangles, and the pill takes its own layer's rectangle off.
- Placing a fixed box from the visual viewport alone, as the sheet's fit and the search bar do, keeps `offsetTop`.

The tests stand in for an iPhone by taking the slide off every rectangle and moving `scrollY` by it.
