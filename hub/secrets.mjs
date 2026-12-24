// The hub's tokens, one file for every integration (docs/adr/2026-11-05-0141-the-hub-sends-reviewer-slack-messages-with-its-own-token.md):
// ~/.claude/kickflip/secrets.json, mode 600, outside any repo, {linear?: {...}}. Each section belongs to its
// integration's module (tickets/linear.mjs), and only that module's status, never a token, leaves for a page. Slack has no
// token: the hub reaches it through Claude's Slack connector
// (docs/adr/2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { recordKey } from '../shared/setting-audit.mjs';

const dirOf = (home = os.homedir()) => path.join(home, '.claude', 'kickflip');
const secretsFile = (home) => path.join(dirOf(home), 'secrets.json');

function write(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file);
}

function readAll(home) {
  try { return JSON.parse(fs.readFileSync(secretsFile(home), 'utf8')) || {}; } catch { return {}; }
}

// → the integration's saved section, or null
export const readSecret = (name, home) => readAll(home)[name] || null;

// Replaces the integration's section; null removes it. A move of its `key` gets a line in the hub's audit that says it was
// set, replaced or removed, and for which workspace, never a value (shared/setting-audit.mjs recordKey).
export function writeSecret(name, value) {
  const { [name]: was, ...rest } = readAll();
  write(secretsFile(), value ? { ...rest, [name]: value } : rest);
  const workspace = (value ?? was)?.workspace;
  recordKey(`${name} key`, was?.key, value?.key, workspace ? { workspace } : {});
}
