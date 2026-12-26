'use strict';
const fs = require('node:fs');
const vm = require('node:vm');
const { ROOT } = require('../test/helpers');
// Use production client code. Stub only UI hooks, local chat context and transport.
module.exports = function client(lang, fetch) {
  const noop = () => {};
  const ctx = { persistLocal:noop,pushNow:noop,settleRemote:noop,navigator:{onLine:true},agFull:()=>false,
    fetch, setInterval:noop,clearInterval:noop,AbortController, AbortSignal, TextDecoder, clearTimeout, setTimeout, notices: [],
    curModel: () => ({ id: 'm1', name: 'Mock' }), S: { projects: [] }, A: {},
    PremierArtifact: { forChat: noop, extract: () => [] },
    liveMap: new Map(), busyMap: new Map(), resumeMap: new Map(), OPEN: new Set(),
    esc: x => String(x).replaceAll('<', '&lt;'), render: noop, renderChat: noop,
    renderPlan: noop, save: noop, toBottom: noop, requestAnimationFrame: noop,
    document: { addEventListener: noop }, window: { addEventListener: noop },
    fsInfo: noop, fsCancel: noop, agUsable: () => false, clUsable: () => true,
    buildHistory: () => [{ role: 'user', content: 'напиши скрипт и запусти' }],
    toast: x => ctx.notices.push(x),
  };
  for (const file of ['agent.js', 'js/05-chat.js']) {
    const filename = `${ROOT}/public/${lang === 'en' ? 'en/' : ''}${file}`;
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), ctx, { filename });
  }
  return ctx;
};
