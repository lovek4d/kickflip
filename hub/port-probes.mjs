// What the hub's supervisor (hub.mjs startHub) asks of a site's port: who holds it, whether it accepts a connection,
// and whether its server answers HTTP.
import http from 'node:http';
import net from 'node:net';
import { execFileAndWait } from '../shared/waiting-command.mjs';

// Whether something listens on the port, within PROBE_TIMEOUT.
const PROBE_TIMEOUT = 2000;
// The process listening on 127.0.0.1's port, {pid, command}, as lsof and ps name it; null when neither can.
export function portHolder(port) {
  try {
    const pid = Number(execFileAndWait('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' }).trim().split('\n')[0]);
    return { pid, command: execFileAndWait('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).trim() };
  } catch { return null; }
}

// Whether a process's command line ends in the site's own last argument (its dir), exactly: a server for a folder whose
// path merely contains this one's is another board's.
export function runsSite(command, site) {
  return command.endsWith(' ' + site.cmd[site.cmd.length - 1]);
}

/** @param {number} port */
export function tcpProbe(port) {
  return new Promise((resolve) => {
    const s = net.connect({ port, host: '127.0.0.1' });
    const done = (ok) => { s.destroy(); resolve(ok); };
    s.setTimeout(PROBE_TIMEOUT, () => done(false));
    s.on('connect', () => done(true));
    s.on('error', () => done(false));
  });
}

// Whether a server on port answers HTTP: any response within PROBE_TIMEOUT. A server whose event loop is stuck still
// accepts connections, which tcpProbe counts as up.
/** @param {number} port */
export function httpProbe(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/_claude/health', timeout: PROBE_TIMEOUT }, (res) => { res.destroy(); resolve(true); });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
  });
}
