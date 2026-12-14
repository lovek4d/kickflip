// Hub › Slack's routes (hub.mjs serves them; the pane is board/public/view-hub-settings.js):
//   /_hub/api/slack-emoji        GET its reaction emoji and signature line (views.mjs prEmojiView)
//   /_hub/settings/slack-emoji   POST state=approved|merged|closed|signature, emoji=<name>, empty for the default
//                                (slack.mjs setPREmoji, setSignOff) → /_hub/api/slack-emoji's JSON, or 400 {error}
//   /_hub/settings/slack-retry   POST runs the Slack poll now, backed off or not (slack-poll.mjs run), and waits for it →
//                                /_hub/api/settings's JSON
import { readPREmoji, setPREmoji, readSignOff, setSignOff, signOffLine } from './slack.mjs';
import { prEmojiView } from './views.mjs';

const emojiData = () => prEmojiView({ picks: readPREmoji(), signOff: readSignOff(), line: signOffLine() });

// poller is slack-poll.mjs's; settingsData() is what /_hub/api/settings answers; the rest are the hub's request helpers,
// json whether the request asks for JSON. → handle(req, res, p, json, sendJSON): answers one of the routes above and
// returns true, else false.
export function slackRoutes({ poller, settingsData, readBody, redirect, log }) {
  return async (req, res, p, json, sendJSON) => {
    if (p === '/_hub/api/slack-emoji' && req.method === 'GET') sendJSON(200, await emojiData());
    else if (p === '/_hub/settings/slack-emoji' && req.method === 'POST') {
      const f = new URLSearchParams(await readBody(req, 4 * 1024));
      const signature = f.get('state') === 'signature';
      try { await (signature ? setSignOff(f.get('emoji') || '') : setPREmoji(f.get('state'), f.get('emoji') || '')); } catch (e) { sendJSON(400, { error: e.message }); return true; }
      log(`slack: ${signature ? 'sign-off' : `${f.get('state')} PR`} emoji ${f.get('emoji') ? `set to ${f.get('emoji')}` : 'back to its default'}`);
      sendJSON(200, await emojiData());
    } else if (p === '/_hub/settings/slack-retry' && req.method === 'POST') {
      await poller.run({ retry: true });
      if (json) sendJSON(200, await settingsData()); else redirect(res, '/_hub/#slack');
    } else return false;
    return true;
  };
}
