'use strict';
// Share only infrastructure checks. Never cache user permissions or tool results.
function singleFlight(probe) {
  let pending;
  return (...args) => {
    if (!pending) pending = Promise.resolve().then(() => probe(...args)).finally(() => { pending = undefined; });
    return pending;
  };
}
function searchGate(now = Date.now) {
  const failures = new Map();
  function configured({provider, key}) {
    return ['bing','duckduckgo'].includes(provider) ||
      (['serper','tavily','brave','yandex'].includes(provider) && typeof key === 'string' && !!key.trim());
  }
  // One bounded entry per provider. A configuration change permits an immediate retry.
  function identity(cfg) {
    return require('node:crypto').createHash('sha256').update(String(cfg.key || '')).digest('hex');
  }
  function available(cfg) {
    if (!configured(cfg)) return false;
    const last = failures.get(cfg.provider);
    return !last || now() >= last.until || last.id !== identity(cfg);
  }
  async function run(cfg, request) {
    if (!available(cfg)) throw Error('Поиск недоступен. Сообщи об этом пользователю, не повторяй запрос.');
    try { return await request(); }
    catch (err) {
      // Do not suppress other users' searches on an individual invalid query.
      const status = /^(?:Bing|Brave|Tavily|Serper|DuckDuckGo|Яндекс) (\d{3})(?: |$)/.exec(err.message)?.[1];
      if (!status || [401,403,408,429].includes(+status) || +status >= 500)
        failures.set(cfg.provider, {id:identity(cfg), until:now()+15000});
      throw Error('Поиск не удался. Сообщи об этом пользователю, не выдавай сведения за проверенные.');
    }
  }
  return {available, configured, run};
}
module.exports = {singleFlight, searchGate};
