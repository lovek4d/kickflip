// The background priority wrapper (background.mjs backgroundArgv), watched by a test: what the board starts through it.
import fs from 'node:fs';
import path from 'node:path';
import { backgroundArgv } from './background.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

// The wrapper's command on this host.
export const [wrapper] = await backgroundArgv([]);

// A fake of the host's wrapper first on PATH until t ends: it logs how it was called and execs the command, the first
// argument that is an absolute path, as the real one does. → the calls it logged so far, one line each, whatever
// newlines their arguments hold, such as an agent's prompt
export function fakeWrapper(t) {
  const dir = tempDir('wrappers-');
  const log = path.join(dir, 'wrapped.log');
  fs.writeFileSync(path.join(dir, wrapper), `#!/bin/sh
printf '%s\\n' "$(printf '%s ' ${wrapper} "$@" | tr '\\n' ' ')" >> ${JSON.stringify(log)}
while [ $# -gt 0 ] && [ "\${1#/}" = "$1" ]; do shift; done
exec "$@"
`, { mode: 0o755 });
  const old = process.env.PATH;
  process.env.PATH = `${dir}:${old}`;
  t.after(() => { process.env.PATH = old; fs.rmSync(dir, { recursive: true, force: true }); });
  return () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : []);
}
