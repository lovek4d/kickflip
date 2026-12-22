// Hub › Slack's routes (hub.mjs serves them; the pane is board/public/view-hub-settings.js):
//   /_hub/settings/slack-emoji   POST state=approved|merged|closed|signature, emoji=<name>, empty for the default
//                                (slack.mjs setPREmoji, setSignOff) → Hub › Slack's emoji rows (views.mjs
//                                prEmojiView), or 400 {error}
//   /_hub/settings/slack-retry   POST runs the Slack poll now, backed off or not (slack-poll.mjs run), and waits for it →
//                                /_hub/api/settings's JSON
//   /_hub/settings/slack         POST value=on|off turns Slack on or off (slack.mjs setSlackOn) → /_hub/api/settings's
//                                JSON, or 400 {error}; on starts the Slack poll without waiting for it
import { readPREmoji, setPREmoji, readSignOff, setSignOff, setSlackOn, signOffLine } from './slack.mjs';
import { prEmojiView } from './views.mjs';

// prEmojiView's input as saved now, which the settings data's slackEmoji and a save's answer are drawn from.
export const slackEmoji = () => ({ picks: readPREmoji(), signOff: readSignOff(), line: signOffLine() });

// poller is slack-poll.mjs's; settingsData() is what /_hub/api/settings answers; changed() tells every page to read
// again, once the first call after turning on has ended; track(promise) holds the hub's exit for it; the rest are the
// hub's request helpers, json whether the request asks for JSON. → handle(req, res, p, json, sendJSON): answers one of
// the routes above and returns true, else false.
export function slackRoutes({ poller, settingsData, readBody, redirect, log, changed, track }) {
  return async (req, res, p, json, sendJSON) => {
    if (p === '/_hub/settings/slack-emoji' && req.method === 'POST') {
      const f = new URLSearchParams(await readBody(req, 4 * 1024));
      const signature = f.get('state') === 'signature';
      try { await (signature ? setSignOff(f.get('emoji') || '') : setPREmoji(f.get('state'), f.get('emoji') || '')); } catch (e) { sendJSON(400, { error: e.message }); return true; }
      log(`slack: ${signature ? 'sign-off' : `${f.get('state')} PR`} emoji ${f.get('emoji') ? `set to ${f.get('emoji')}` : 'back to its default'}`);
      sendJSON(200, prEmojiView(slackEmoji()));
    } else if (p === '/_hub/settings/slack-retry' && req.method === 'POST') {
      await poller.run({ retry: true });
      if (json) sendJSON(200, await settingsData()); else redirect(res, '/_hub/#slack');
    } else if (p === '/_hub/settings/slack' && req.method === 'POST') {
      const value = new URLSearchParams(await readBody(req, 4 * 1024)).get('value');
      if (value !== 'on' && value !== 'off') { sendJSON(400, { error: 'slack takes on or off' }); return true; }
      await setSlackOn(value === 'on');
      log(`slack: turned ${value}`);
      if (value === 'on') track(poller.run({ retry: true }).then(changed, (e) => log('slack poll failed:', e.message)));
      if (json) sendJSON(200, await settingsData()); else redirect(res, '/_hub/#slack');
    } else return false;
    return true;
  };
}
