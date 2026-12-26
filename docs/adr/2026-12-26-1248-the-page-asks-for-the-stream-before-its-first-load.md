# The page asks for the stream before its first load

A change made between a page's first load and its joining of the hub's stream reached neither, so it showed only with the next change. The owner asked for a listener that "boots first and then just gets switched on after load".

So `app.html`'s head script asks for `/_hub/stream` before it asks for the board, and holds what the stream says until `shell.js` has mounted the first view, which then hears it. The hub page and every other page of the shell get the same stream, though their first load is asked for later. A signal that comes while the board's first load is out brings one more load once that one ends, as one that comes during any signal's load does; the hub page already did this.

Making the stream first in the script is not enough: a browser connects an `EventSource` a task after it is made, so a board fetched in the same task goes first. In headless Chrome against a scratch hub, the hub received the board's request before the stream's. So the head script's loads go one zero-delay timer later, and the hub then receives the stream's request first.

The load doesn't wait for the stream to open, since a slow or refused stream would then hold up the page. So the page asks once more as a stream opens when a change may have gone by: the board's answer that `app.html` asked for came before the stream opened, the stream had dropped, or `app.html` asked for none, as in a frame with no shell around it. In the usual case the stream, which answers with headers alone, opens first and nothing more is sent. The page's later reads, the hub page's included, are sent after the stream's request, so only their being sent counts; the hub signals its page every 15 seconds anyway.

Considered:
- asking once more on every first open, which costs a request on each app open for a gap that is rarely there;
- the server telling each board's change number as the stream opens, which the hub, holding every board's stream for every page, would have to ask each board for.

Extends [the browser's polls ride the change stream](2026-11-15-1921-the-browsers-polls-ride-the-change-stream.md).
