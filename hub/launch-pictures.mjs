// The Home Screen app's launch pictures, which iOS shows from the tap until the page draws, and the head tags that
// have it use them. docs/logo/draw.mjs draws them into hub/launch/.
// [The Home Screen app opens on a dark picture of the skateboard](../docs/adr/2026-12-31-2305-the-home-screen-app-opens-on-a-dark-picture-of-the-skateboard.md)
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

// Each screen of an iPhone that runs iOS 18 or later, upright, as a media query sizes it: width and height in points,
// and pixels to a point. The last two are the iPhone Duo's, closed and open.
const SCREENS = [
  [375, 667, 2], [414, 896, 2],
  [375, 812, 3], [390, 844, 3], [393, 852, 3], [402, 874, 3], [414, 896, 3], [420, 912, 3], [428, 926, 3], [430, 932, 3], [440, 956, 3],
  [466, 678, 3], [669, 951, 3],
];

// Each screen's picture upright and on its side, width and height the picture's own pixels. device-width and
// device-height stay the upright screen's in both.
export const LAUNCH_PICTURES = SCREENS.flatMap(([w, h, scale]) => ['portrait', 'landscape'].map((orientation) => {
  const [width, height] = (orientation === 'portrait' ? [w, h] : [h, w]).map((side) => side * scale);
  return {
    width, height, scale,
    file: `hub/launch/${width}x${height}.png`,
    media: `(device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${scale}) and (orientation: ${orientation})`,
  };
}));

// iOS keeps the picture from when the app was added to the Home Screen; the file's mtime in the address has a later add
// read a redrawn one.
function href(file) {
  let v = '0';
  try { v = Math.floor(fs.statSync(fileURLToPath(new URL(`../${file}`, import.meta.url))).mtimeMs).toString(36); } catch {}
  return `${file.replace('hub/', '/_hub/')}?v=${v}`;
}

// iOS asks for a launch picture only of a page that says it is a web app in this tag, whatever its manifest says.
export const launchHead = () => ['<meta name="apple-mobile-web-app-capable" content="yes">', '<meta name="mobile-web-app-capable" content="yes">',
  ...LAUNCH_PICTURES.map((p) => `<link rel="apple-touch-startup-image" media="${p.media}" href="${href(p.file)}">`)].join('\n');
