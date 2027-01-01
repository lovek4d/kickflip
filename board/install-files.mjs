// An install's files (board.mjs item set --install), which public/installs/<folder>/ holds, and when the board last began
// serving each. iOS tells a page nothing about an install, but it asks for the manifest to show its prompt and for the
// app file to install it, so the page's waiting Install asks here (board/public/ui-try.js).
// [A tapped Install waits until the phone takes the app](../docs/adr/2026-12-31-1830-a-tapped-install-waits-until-the-phone-takes-the-app.md)

// iOS's over-the-air installer fetches these itself and wants the manifest as XML; Android installs an .apk.
export const INSTALL_TYPES = { '.plist': 'text/xml; charset=utf-8', '.ipa': 'application/octet-stream', '.apk': 'application/vnd.android.package-archive' };

// An .ipa is found by its folder, since the page knows only the manifest beside it.
const nameOf = (file) => (file.endsWith('.ipa') ? file.replace(/[^/]*$/, '*.ipa') : file);

// served() is called as a file of an install is about to go out.
/** @param {() => void} served @param {() => number} [now] */
export function installFiles(served, now = Date.now) {
  const last = new Map();
  const age = (name) => (last.has(name) ? now() - last.get(name) : null);
  return {
    // A request's path, for a file the board has.
    serving(p) {
      const file = /^\/installs\/(.+\.(?:plist|ipa|apk))$/.exec(p)?.[1];
      if (!file) return;
      last.set(nameOf(file), now());
      // The board server's log keeps each with its time, to show the order a phone asks in.
      console.log(`${new Date(now()).toISOString()} Serving install file ${file}`);
      served();
    },
    // file: the install's manifest or .apk under installs/. → {manifest, app}: ms since each last went out, or null
    ages(file) {
      const apk = file.endsWith('.apk');
      return { manifest: apk ? null : age(file), app: age(apk ? file : nameOf(file.replace(/[^/]*$/, 'app.ipa'))) };
    },
  };
}
