'use strict';
// Only the external Telegram network is simulated. The real server polls this file-backed queue.
const fs = require('node:fs'),
  sleep = require('node:timers/promises').setTimeout;
const orig = global.fetch;
global.fetch = async (url, options) => {
  if (!String(url).startsWith('https://api.telegram.org/')) return orig(url, options);
  const method = String(url).split('/').pop(),
    b = JSON.parse(options.body);
  const ok = (result) => Response.json({ ok: true, result });
  const read = () => JSON.parse(fs.readFileSync('data/tg-sim.json', 'utf8'));
  if (method === 'getMe') return ok({ id: 91, is_bot: true, username: 'PremierMockBot' });
  if (method === 'getChat')
    return ok({ id: -1001234567890, username: 'ChannelOne', title: 'Premier News', type: 'channel' });
  if (method === 'getChatMember')
    return ok({
      status: b.user_id === 91 ? 'administrator' : read().member ? 'member' : 'left',
      user: { id: b.user_id },
    });
  if (method === 'getUpdates') {
    await sleep(35);
    return ok(read().updates.filter((x) => x.update_id >= b.offset));
  }
  if (method === 'sendMessage') fs.appendFileSync('data/tg-out.ndjson', JSON.stringify(b) + '\n');
  return ok(true);
};
