# The Home Screen app opens on a dark picture of the skateboard

From the tap on the Home Screen icon until the page draws, the app showed an empty screen. The owner wants it dark rather than light when in doubt, so it shows one picture for both themes: the skateboard on black, which is `--bg` in dark.

- **The tag.** iOS asks for a launch picture only of a page with `apple-mobile-web-app-capable`. The manifest's `display: standalone` alone gets none: on a simulated iPhone (iOS 27.3) the picture was never asked for without the tag, and with it was fetched as the app was added and shown on a cold open, in light and dark. The app's screen measured the same with the tag as without it, upright and on its side.
- **One picture, whatever the theme.** iOS is reported to keep the light or dark picture from the day the app was added ([WebKit bug 259328](https://bugs.webkit.org/show_bug.cgi?id=259328)). In light mode the app therefore goes from black to its light page.
- **Every screen has its own.** iOS takes only a picture whose pixels and media query match the screen, upright and on its side. `hub/launch-pictures.mjs` lists the screens of the iPhones that run iOS 18 or later, `node docs/logo/draw.mjs` draws `hub/launch/`, and the app and the down page link them from that one list. A new screen size is a line in the list and a draw. The one on its side shows when the app is opened with the phone held sideways.
- **The service worker leaves them alone.** iOS reads the one it needs as the app is added; the worker keeps only the shell's scripts and styles.

An app already on the Home Screen keeps what it was added with: it has to be removed and added again.
