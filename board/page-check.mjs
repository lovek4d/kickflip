// The page checks a board command runs before it takes a page (render-check.mjs, which drives headless Chrome over
// node:http, so it loads only when a check runs); none with KICKFLIP_RENDER_CHECK off.
const pageCheck = (name) => (process.env.KICKFLIP_RENDER_CHECK === 'off' ? undefined : async (...args) => (await import('./render-check.mjs'))[name](...args));
export const renderCheck = () => pageCheck('checkOptionsRender');
export const visualCheck = () => pageCheck('checkVisualReads');
// And the pictures of a page that its Linear comment holds (tickets/linear-mirror.mjs).
export const pagePictures = () => pageCheck('pagePictures');
