# A serve waits out its window for the first response

lovek4d/kickflip#1668. A serve is ready once `GET /` on the port its build script printed starts a response. The manager has 60 seconds from the port line to hear one. Each probe gave up after 1 second, so a page that always took longer to answer failed every probe while the server was up.

Each probe now waits until the 60-second window ends (`hub/try-probe.mjs`), and one is in flight at a time. A refused connection fails at once and is asked again 250 ms later. A connection that is only accepted is no answer: a main serve's old server may still hold the port, and it must not read as the new one. A page that never answers fails at the end of the window.

The probe after a run is stopped, which looks for a server left on the port, still waits 1 second.
