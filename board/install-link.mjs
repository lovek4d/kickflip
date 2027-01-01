import path from 'node:path';
import { replaceJSON } from './files.mjs';
import { fail, needSite, text } from './checks.mjs';
import { hubPath } from '../shared/tailnet.mjs';

// docs/adr/2026-10-29-1729-a-device-app-card-carries-an-install-link.md
// iOS installs over the air only from an itms-services:// manifest link, and Android from an https .apk.
// A link to this hub's own files is stored without its host
// ([An install's address is made when it is used](../docs/adr/2026-12-31-2359-an-installs-address-is-made-when-it-is-used.md)).
/** @param {{install?: any, installSha?: any, installLabel?: any, clearInstall?: any}} flags */
export async function installOf({ install, installSha, installLabel, clearInstall }) {
  if (install === undefined) {
    if (installSha !== undefined || installLabel !== undefined) fail('--install-sha and --install-label go with --install <url>');
    return clearInstall ? null : undefined;
  }
  if (clearInstall) fail('pass --install or --clear-install, not both');
  let url;
  try { url = new URL(String(install).trim()); } catch { url = null; }
  if (!url || !['https:', 'itms-services:'].includes(url.protocol)) fail(`--install takes an https:// or itms-services:// URL, not "${install}"`);
  if (url.protocol === 'itms-services:' && !(url.searchParams.get('action') === 'download-manifest' && /^https:\/\//.test(url.searchParams.get('url') || ''))) {
    fail('--install: an itms-services:// URL needs ?action=download-manifest&url=https://…/manifest.plist');
  }
  const sha = installSha === undefined ? undefined : /^[0-9a-f]{7,40}$/i.test(installSha) ? installSha.toLowerCase() : fail(`--install-sha takes a commit sha of 7 to 40 hex digits, not "${installSha}"`);
  const given = String(install).trim();
  const ios = url.protocol === 'itms-services:';
  const file = ios ? url.searchParams.get('url') : given;
  const path = await hubPath(file);
  const kept = path === file ? given : ios ? `itms-services://?action=download-manifest&url=${path}` : path;
  return { url: kept, ...(installLabel === undefined ? {} : { label: text(installLabel, '--install-label') }), built_at: new Date().toISOString(), ...(sha ? { sha } : {}) };
}

/** @param {string} site @param {{install?: any, installSha?: any}} flags */
export async function setMainInstall(site, { install, installSha }) {
  const built = await installOf({ install, installSha });
  if (!built) fail('main set needs --install <url>');
  const file = path.join(needSite(site), 'data', 'main.json');
  await replaceJSON(file, { install: built });
  return { file, lines: ['main install set'] };
}
