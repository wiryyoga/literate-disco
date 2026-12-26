'use strict';
// Открытый кабинет: статус с сервера, не из состояния браузера.
(() => {
  let busy = false;
  async function verify() {
    if (busy || document.hidden) return;
    busy = true;
    try {
      const res = await fetch('/api/dev/telegram/status', {
        cache: 'no-store',
        signal: AbortSignal.timeout(11000),
      });
      if (res.status === 401) return location.replace('/login');
      if (!res.ok || !(await res.json()).ok) {
        document.body.hidden = true;
        location.reload();
        return;
      }
      document.body.hidden = false;
    } catch {
      document.body.hidden = true;
      location.reload();
    } finally {
      busy = false;
    }
  }
  document.addEventListener('visibilitychange', verify);
  window.addEventListener('pageshow', verify);
  window.addEventListener('focus', verify);
  window.addEventListener('pagehide', () => {
    document.body.hidden = true;
  });
  setInterval(verify, 6000);
})();
