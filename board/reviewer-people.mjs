// How long Reviewers waits for the GitHub list, so the answer comes before the hub's proxy gives up on the board and the
// page reads that as a restart (docs/adr/2026-11-13-2234-a-limit-a-person-sees-stays-and-its-test-passes-the-runner.md).
const PEOPLE_WAIT_MS = Number(process.env.KICKFLIP_PEOPLE_WAIT_MS) || 12_000;
const afterWait = (what) => new Promise((_, reject) => setTimeout(() => reject(new Error(`${what} did not answer in time`)), PEOPLE_WAIT_MS).unref());

// docs/adr/2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md
// What Board settings' Reviewers picks from: the board repo's GitHub collaborators. Slack has no list: Claude's Slack
// connector can't list the workspace's people, so a reviewer's Slack member id is typed. githubPeople is null when the
// board has no GitHub repo; giveUp(what) rejects once the lookup has been waited on long enough. A list that can't be
// fetched or is given up on is empty, where a typed login still works, with the reason.
// → {slack: null, github, slackProblem, githubProblem?}
export const SLACK_PEOPLE_PROBLEM = "Type the reviewer's Slack member ID (U…), from their Slack profile's ⋮ › Copy member ID: Claude's Slack connector can't list the workspace's people.";
export async function reviewerPeople({ githubPeople, giveUp = afterWait }) {
  const out = { slack: null, github: [], slackProblem: SLACK_PEOPLE_PROBLEM };
  if (!githubPeople) return out;
  try { out.github = await Promise.race([githubPeople(), giveUp('GitHub')]); } catch (e) { out.githubProblem = `GitHub: ${e.message}`; }
  return out;
}
