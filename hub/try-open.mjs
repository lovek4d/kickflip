// The try port of each run that has one (try.mjs): its relay (try-relay.mjs) and, with the tailnet on, its mapping.
import { adapter } from '../shared/tailnet.mjs';
import { failureError, firstLine } from '../shared/failure.mjs';
import { createRelay, listenOn } from './try-relay.mjs';

// live(): every run that may hold a port. exposedElsewhere(run): whether another run's build now maps run's port.
// publicPort(run): the try port it takes. dropPort(run): frees it.
export function tryOpening({ live, exposedElsewhere, publicPort, dropPort, isStopping, tailnet, relayPort, gate, signedIn, hubAddress, now, log }) {
  // Each try port's last line, so one it repeats on every tick is logged once per change: port → the line.
  const portLines = new Map();
  const portLog = (port, line) => { if (portLines.get(Number(port)) !== line) log(line); portLines.set(Number(port), line); };
  async function removePort(port) {
    try { await adapter.unservePort(port); }
    catch (e) { portLog(port, `try port ${port}: could not close port: ${(e.stderr || e.message).trim()}`); }
  }
  async function openPort(run) {
    run.https = publicPort(run);
    run.relay = createRelay(run, { gate, signedIn, hubAddress, log, now });
    // The relay listens on the try port on this host, where the host's browser opens it; while the tailnet is on,
    // tailscale serve maps the same port on the tailnet to it. Main's old run, still serving while this one came up, or a
    // stopped preview this one starts again, gives the port up now that this one answers.
    for (const other of live()) if (other !== run && other.https === run.https && other.relay?.listening) other.relay.close();
    try { await listenOn(run.relay, relayPort(run.https), log); }
    catch (e) { throw new Error(`Couldn't open try port ${run.https}: ${e.code === 'EADDRINUSE' ? `another program listens on 127.0.0.1:${run.https}` : e.message}`); }
    if (run.stopped || !tailnet()) return;
    run.exposed = true;
    try { await adapter.servePort(run.https, `http://127.0.0.1:${run.relay.address().port}`); }
    catch (e) {
      // Tailscale can print a warning about its version ahead of its error.
      const said = (e.stderr || e.message).trim();
      throw failureError(`Couldn't open try port ${run.https}: ${firstLine(said.replace(/^Warning: .*$/gm, '')) || firstLine(said)}`, said);
    }
  }
  async function closePort(run) {
    run.closing = true;
    await run.opening?.catch(() => {});
    // A stopping hub leaves its try ports mapped: the next hub starts before this one has exited, re-serves the same fixed
    // ports, and its startup sweep removes any no run claims. Main's old run leaves the port its successor now maps.
    if (run.exposed && !isStopping() && !exposedElsewhere(run) && tailnet()) await removePort(run.https);
    if (run.relay) {
      for (const socket of run.sockets) socket.destroy();
      await new Promise((resolve) => run.relay.close(resolve));
    }
    if (!run.keepPort) dropPort(run);
  }
  // A try port's mapping can still go missing outside this hub, or the tailnet was turned on while it served, so each tick
  // with the tailnet on serves again any open port whose mapping isn't its relay. Main's old run, whose relay gave the
  // port to its successor, has none.
  async function reserve() {
    if (!tailnet()) return;
    const open = live().filter((run) => run.ready && run.relay?.address() && !run.closing);
    if (!open.length) return;
    let served;
    try { served = await adapter.servedPorts(); }
    catch (e) { log(`try ports check: ${(e.stderr || e.message).trim()}`); return; }
    for (const run of open) {
      // A run stopped while the status was read, such as Main's old run once its successor took the port, keeps no mapping.
      if (run.stopped) continue;
      const relay = `http://127.0.0.1:${run.relay.address().port}`;
      const target = served[run.https];
      if (target === relay) { portLines.delete(run.https); continue; }
      portLog(run.https, `try port ${run.https}: its serve mapping was ${target ? 'changed' : 'gone'}; serving it again`);
      try { await adapter.servePort(run.https, relay); run.exposed = true; }
      catch (e) { portLog(run.https, `try port ${run.https}: could not serve it again: ${(e.stderr || e.message).trim()}`); }
    }
  }
  return { openPort, closePort, removePort, reserve };
}
