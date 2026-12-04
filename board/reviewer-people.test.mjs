import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reviewerPeople, SLACK_PEOPLE_PROBLEM } from './reviewer-people.mjs';

const never = () => new Promise(() => {});

// docs/adr/2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md
test("Reviewers lists the repo's GitHub collaborators; Slack has no list, so it says how to find a member id", async () => {
  assert.deepEqual(await reviewerPeople({ githubPeople: async () => ['ann-gh'], giveUp: never }), { slack: null, github: ['ann-gh'], slackProblem: SLACK_PEOPLE_PROBLEM });
  assert.deepEqual(await reviewerPeople({ githubPeople: null, giveUp: never }), { slack: null, github: [], slackProblem: SLACK_PEOPLE_PROBLEM });
  assert.deepEqual(await reviewerPeople({ githubPeople: async () => { throw new Error('gh: not logged in'); }, giveUp: never }),
    { slack: null, github: [], slackProblem: SLACK_PEOPLE_PROBLEM, githubProblem: 'GitHub: gh: not logged in' });
});

// docs/adr/2026-11-13-2234-a-limit-a-person-sees-stays-and-its-test-passes-the-runner.md
test('Reviewers gives up on a GitHub lookup that has not answered by its wait, naming it', async () => {
  const gaveUp = [];
  const giveUp = (what) => { gaveUp.push(what); return Promise.reject(new Error(`${what} did not answer in time`)); };
  assert.deepEqual(await reviewerPeople({ githubPeople: never, giveUp }),
    { slack: null, github: [], slackProblem: SLACK_PEOPLE_PROBLEM, githubProblem: 'GitHub: GitHub did not answer in time' });
  assert.deepEqual(gaveUp, ['GitHub']);
});
