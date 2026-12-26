// Premier — клиент: плашка «подпишись на Telegram» после регистрации. Показывается один раз
// (пометка в localStorage), живёт 5 секунд, закрыть её нельзя: ни крестика, ни клика по фону.
// Свежесть аккаунта — по window.ME.created (его печатает сервер в <!--ME-->).
(function tgBanner() {
  const b = document.getElementById('tgBanner');
  if (!b) return;
  // Разметка стоит рядом с tgCard внутри сайдбара: переносим на тело, чтобы position:fixed
  // не считался от трансформированного предка и не уезжал вместе с закрытым дровером.
  document.body.appendChild(b);
  const EN = document.documentElement.lang === 'en';
  const T = EN
    ? { title: 'Welcome to Premier!', sub: 'Subscribe to our Telegram — news and updates', go: 'Subscribe' }
    : { title: 'Добро пожаловать в Premier!', sub: 'Подпишитесь на наш Telegram — новости и обновления', go: 'Подписаться' };
  b.querySelector('#tgbTitle').textContent = T.title;
  b.querySelector('#tgbSub').textContent = T.sub;
  b.querySelector('#tgbGo').textContent = T.go;

  const FRESH = 24 * 3600e3;   // считаем «только что зарегистрировался» сутки
  const SHOW_MS = 5000;        // плашка держится ровно 5 секунд
  const KEY = 'premier-tg-banner';
  let seen = false;
  try { seen = !!localStorage.getItem(KEY); } catch {}
  const created = window.ME && window.ME.created ? Date.parse(window.ME.created) : NaN;
  if (seen || !Number.isFinite(created) || Date.now() - created > FRESH) return;

  setTimeout(() => {
    b.hidden = false;
    requestAnimationFrame(() => requestAnimationFrame(() => b.classList.add('on')));
    try { localStorage.setItem(KEY, '1'); } catch {}
    setTimeout(() => {
      b.classList.remove('on');
      setTimeout(() => { b.hidden = true; }, 400);
    }, SHOW_MS);
  }, 900);
})();
