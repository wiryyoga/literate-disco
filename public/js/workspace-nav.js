(() => {
  const key = 'premier:api-return:' + ME.id;
  const english = document.documentElement.lang === 'en';

  // The chat cache is shared across tabs, but an API round trip belongs to this tab.
  function restoreSelection() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(key));
      if (!saved) return;
      sessionStorage.removeItem(key);
      if (saved.cur && !S.chats.some(c => c.id === saved.cur)) return;
      S.cur = saved.cur;
      S.proj = S.projects.some(p => p.id === saved.proj) ? saved.proj : null;
      window.premierReturningToChat = true;
    } catch {}
  }
  restoreSelection();
  window.addEventListener('pageshow', e => { if (e.persisted) restoreSelection(); });

  document.addEventListener('click', e => {
    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    if (!e.target.closest('a[data-api-link]')) return;
    if (PEND.some(file => file.loading) || !composerDrafts.saveDraft()) {
      e.preventDefault();
      toast(english ? 'Your draft isn’t saved yet. Finish uploading or open API in a new tab.' : 'Черновик ещё не сохранён. Дождитесь загрузки или откройте API в новой вкладке.', 'warn');
      return;
    }
    persistLocal();
    try { sessionStorage.setItem(key, JSON.stringify({ cur: S.cur, proj: S.proj })); } catch {}
  });

  function showAccount() {
    if (location.hash !== '#account') return;
    history.replaceState(history.state, '', location.pathname + location.search);
    openAccount();
  }
  window.addEventListener('DOMContentLoaded', showAccount);
  window.addEventListener('hashchange', showAccount);
})();
