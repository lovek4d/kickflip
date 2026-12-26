# The phone's search bar hides while another box is typed in

Extends [the board page's phone bottom bar hides while a text field has focus](2026-11-07-0935-the-phone-bottom-bar-hides-while-typing.md).

The owner (#2117), verbatim: "Search box floats up when keyboard is opened on a different box, should stay anchored to the bottom header".

The search bar is fixed just above the bottom bar. While another box was typed in, the bottom bar hid and the search bar kept its place, and iOS lets a drag slide the view down to the page's end with the keyboard up, so the search bar showed in mid-air above the keyboard with an empty strip under it. Seen on a simulated iPhone, in Safari and in the Home Screen app.

- Under 700px wide, `:root.typing` hides the search bar (`display: none`) as it hides the bottom bar and the +. Both bars come back together, and the search's words stay.
- The search's own field is a search input, which doesn't set `typing`, so searching keeps the bar above the keyboard.
- `--app-bottom` and the search's lift of the page's bottom space stay, so the page does not move.

The bar can't stay anchored to the bottom bar, as asked, while that bar is itself hidden.

Amended by [an iPhone's Home Screen page goes back once the keyboard has closed](2026-12-26-1057-an-iphones-home-screen-page-goes-back-once-the-keyboard-has-closed.md): while the search's own field has focus the bottom bar hides too, and the search bar sits on the keyboard.

Not checked on a phone.
