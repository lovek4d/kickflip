// Linear's routes for New board and External tickets (hub.mjs serves them):
//   /_hub/api/linear GET {set, workspace, url_key, teams: [{key, name}], projects: [{id, name, team}]} through Hub's Linear
//                     key, {set: false} without one, {set: true, refused: true, …} once Linear refused it, or with
//                     error when Linear can't be reached
//   /_hub/linear/projects POST {team, name} creates a Linear project in that team → {id, name, team}
import { LinearError, linearStatus, savedClient } from '../tickets/linear.mjs';

async function teamsAndProjects(sendJSON) {
  const status = linearStatus();
  if (!status.set || status.refused) return sendJSON(200, status);
  try {
    const teams = await savedClient().teams();
    return sendJSON(200, { ...linearStatus(), teams: teams.map(({ key, name }) => ({ key, name })),
      projects: teams.flatMap((t) => t.projects.map((pr) => ({ id: pr.id, name: pr.name, team: t.key }))) });
  } catch (e) { if (!(e instanceof LinearError)) throw e; return sendJSON(200, { ...linearStatus(), error: e.message }); }
}

async function newProject(req, sendJSON, readJSONBody) {
  const linear = savedClient();
  if (!linear) return sendJSON(400, { error: 'Add a Linear key on Hub first.' });
  let input;
  try { input = await readJSONBody(req, 4 * 1024); } catch (e) { return sendJSON(e.status || 400, { error: 'Send the team and project name as JSON.' }); }
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 80 || typeof input.team !== 'string' || !/^[A-Z][A-Z0-9]*$/.test(input.team)) return sendJSON(400, { error: 'Name the project and its team.' });
  try { return sendJSON(200, await linear.createProject(input.team, name)); }
  catch (e) { if (!(e instanceof LinearError)) throw e; return sendJSON(e.status, { error: e.message }); }
}

// readJSONBody is the hub's. → handle(req, res, p, sendJSON): answers one of the routes above and returns true, else false.
export function linearRoutes({ readJSONBody }) {
  return async (req, res, p, sendJSON) => {
    if (p === '/_hub/api/linear' && req.method === 'GET') await teamsAndProjects(sendJSON);
    else if (p === '/_hub/linear/projects' && req.method === 'POST') await newProject(req, sendJSON, readJSONBody);
    else return false;
    return true;
  };
}
