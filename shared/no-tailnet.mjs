// The no-tailnet adapter: what shared/tailnet.mjs loads once shared/tailscale.mjs is gone, as on a fork that drops the
// tailnet (docs/adr/2026-12-05-0221-the-tailnet-sits-behind-one-removable-adapter.md). The hub serves this host only:
// every serve refuses with NO_TAILNET, and nobody on a tailnet is named.
export const name = 'no tailnet';
export const refusalWords = { account: 'tailnet account', subject: 'The tailnet' };
const refused = () => Object.assign(new Error('This kickflip has no tailnet adapter'), { code: 'NO_TAILNET' });

export const address = async () => { throw refused(); };
export const serveHub = async () => { throw refused(); };
export const unserveHub = async () => '';
export const servePort = async () => { throw refused(); };
export const unservePort = async () => {};
export const servedPorts = async () => ({});
export const node = async () => null;
export const nodeName = async () => '';
export const identityHeaders = [];
export const visitor = () => '';
export const check = async () => ({ prereqs: [{ item: 'Tailnet', state: 'yours', detail: 'this kickflip has no tailnet adapter', fix: 'restore shared/tailscale.mjs' }], root: null });
export const readinessRow = () => ({ ready: false, missing: 'This kickflip has no tailnet adapter', fix: { text: 'Restore shared/tailscale.mjs' } });
