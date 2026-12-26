// Premier — клиент: billing (общие переменные — в 01-core.js; файлы подключаются по порядку в chat.html)
/* ---------- тарифы и оплата ---------- */
let BILL = null;
const PL = { promo: null, months: (() => { try { return +localStorage.getItem('premier:months') || 1; } catch { return 1; } })() };
// оплата сразу на несколько месяцев со скидкой: сроки и скидки задаются в панели («Тарифы и оплата»)
const pmPeriods = () => (BILL && Array.isArray(BILL.periods) && BILL.periods.length ? BILL.periods : [{ months: 1, off: 0 }]);
const pmPeriod = () => { const l = pmPeriods(); return l.find((x) => x.months === PL.months) || l[0]; };
const pmDisc = (price, off) => Math.max(1, Math.round(price * (100 - off) / 100));
const pmMonths = (n) => n + ' ' + (n % 10 === 1 && n % 100 !== 11 ? 'месяц' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'месяца' : 'месяцев');
// цели Яндекс Метрики (если счётчик подключён в панели)
const pmGoal = (g) => { try { if (window.PM_YM && typeof window.ym === 'function') window.ym(window.PM_YM, 'reachGoal', g); } catch {} };
let pmPlansSeen = false;
const fmtD = (t) => new Date(t).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
const rub = (n) => Number(n).toLocaleString('ru-RU') + ' ₽';
const modelOff = (m) => !!m.ultra && BILL?.ultra?.on === false;
const modelPlan = (m) => BILL?.plans.filter((p) => m.plans?.includes(p.id)).sort((a, b) => a.price - b.price)[0];
const tierName = (m) => (!modelOff(m) && modelPlan(m)?.name) || 'Недоступна';
const locked = (m) => !!BILL && (modelOff(m) || !m.plans?.includes(BILL.plan.id));
function explainModelLock(m) {
  if (modelOff(m) || !modelPlan(m)) return toast(`Модель «${m.name}» сейчас недоступна. Выберите другую.`);
  openPlans(`Модель «${m.name}» доступна на тарифе ${tierName(m)}`);
}
// что возвращает сброс: весь дневной лимит или его долю (resets.pct)
const resetGives = () => { const p = BILL?.resets?.pct ?? 100; return p < 100 ? `до ${p}% дневного лимита` : 'дневной лимит'; };
// дневной лимит тарифа — только относительно базового: сами числа сервер браузеру не отдаёт
const planLimit = (p) => p.metered ? (p.price>0?'Лимит пропорционален оплате':'Дневной пробный лимит') : (p.unlimited ? 'Без лимита' : p.base || p.mult == null ? 'Базовый лимит' : 'Лимит ×' + Number(p.mult).toLocaleString('ru-RU'));
async function loadBill() {
  try { const r = await fetch('/api/billing'); if (r.status === 401) return toLogin(); if (r.ok) BILL = await r.json(); } catch {}
  pickModel(); renderPlan(); renderTop(); renderPub();
}
// модель по умолчанию; недоступную по тарифу меняем на доступную
function pickModel() {
  const ok = (m) => m && !locked(m), c = curModel();
  if (ok(c)) return;
  const d = MODELS.find((m) => m.def);
  const next = ok(d) ? d : MODELS.find(ok) || d || MODELS[0];
  if (next && next.id !== S.model) { S.model = next.id; save(); }
}
function renderPlan() {
  const b = BILL; $('planCard').hidden = !b; if (!b) return;
  const top = Math.max(...b.plans.map((p) => p.tier));
  $('pcName').innerHTML = esc(b.plan.name);
  $('pcUp').textContent = b.plan.tier >= top ? 'Тарифы' : 'Улучшить';
  const pcRst = $('pcRst');
  if (pcRst) {
    pcRst.hidden = !b.quota.weekly && (b.quota.metered || !(b.pay && (b.plan.id === 'max' || b.plan.id === 'ultra')));
    pcRst.textContent = b.quota.weekly ? 'Лимиты' : 'Сбросить лимит';
    pcRst.dataset.coreTip = b.quota.weekly
      ? (b.resets.on ? WeeklyUI.resetHelp(b.resets, b.quota.limit) + ' · ' + rub(b.resets.price) : 'Лимиты и покупки')
      : 'Возвращает ' + resetGives() + ' и обнуляет счётчики Python, сайтов и картинок за ' + (b.resetPrice ?? 200) + ' ₽';
  }
  // дневной лимит — полоса с процентом: жёлтая с 80 %, красная на 100 % (quota.state)
  const q = b.quota, bar = !q.unlimited;
  $('pcBarW').hidden = !bar;
  if (bar) { $('pcBar').style.width = q.pct + '%'; $('pcBarW').className = 'pc-bar' + (q.state === 'full' ? ' out' : q.state === 'warn' ? ' low' : ''); }
  $('pcText').innerHTML = q.metered ? `<span>${q.left}% доступно до ${esc(fmtD(q.ends))}</span>` :
    (q.weekly ? [WeeklyUI.usage(q), WeeklyUI.renew(q.ends)].map(line => `<span>${esc(line)}</span>`).join('')
      : `<span>${bar ? `Использовано ${q.pct}% · обновится в 00:00 МСК` : 'Без лимита'}</span>`) +
    (b.plan.until ? `<span>Тариф до ${esc(fmtD(b.plan.until))}</span>` : '');
  if (typeof growthStartSide === 'function') growthStartSide();
  if (typeof growthLimit === 'function') growthLimit(); // строка «Использовано N%» над полем ввода (15-growth.js)
}
function planFeats(p) {
  const top = Math.max(...BILL.plans.map((x) => x.tier)), mods = MODELS.filter((m) => (m.plans || []).includes(p.id)).map((m) => m.name);
  const lim = (n, one, few, many, unl) => n == null ? unl : `${n} ${plural(n, one, few, many)} в день`;
  return [
    planLimit(p),
    mods.length && mods.length === MODELS.length && MODELS.length > 1 ? 'Все модели: ' + mods.join(', ') : mods.length ? 'Модели: ' + mods.join(', ') : 'Базовые модели',

    lim(p.code, 'запуск', 'запуска', 'запусков', 'Python без ограничений').replace(/в день$/, 'Python в день'),
    lim(p.sites, 'сайт', 'сайта', 'сайтов', 'Сайты без ограничений'),
    ...(BILL.images ? [lim(p.images, 'картинка', 'картинки', 'картинок', 'Картинки без ограничений')] : []),
    ...(BILL.cloud ? [p.pc === 0 ? 'Без облачного компьютера' : 'Облачный компьютер' + (p.pc ? ' · ' + (p.pc >= 1024 ? +(p.pc / 1024).toFixed(1) + ' ГБ' : p.pc + ' МБ') : '')] : []),
    p.id === 'pro' || p.id === 'max' || p.tier > 0 ? 'Публикации без плашки Premier' : 'Публикации с плашкой Premier',
    'Интернет, память, файлы и голос',
  ];
}
function openPlans(reason) {
  if (!BILL) { loadBill().then(() => BILL && openPlans(reason)); return; }
  dlgW(true); $('dtitle').textContent = 'Тарифы Premier'; $('modal').classList.add('on');
  const top = Math.max(...BILL.plans.map((x) => x.tier)), pro = BILL.plans.find((x) => x.tier === 1);
  const cards = BILL.plans.map((p) => {
    // срок: цена × число месяцев со скидкой за срок; промокод и скидка первой покупки не суммируются — берём лучшую цену (как и сервер)
    const per = p.price ? pmPeriod() : { months: 1, off: 0 }, mo = per.months, list = p.price * mo, base = mo > 1 && per.off ? pmDisc(list, per.off) : list;
    const cur = p.id === BILL.plan.id, promo0 = PL.promo && (PL.promo.plan ? PL.promo.plan === p.id : !p.strict) && p.price > 0 ? pmDisc(list, PL.promo.discount) : null;
    const promoP = promo0 != null && promo0 <= base ? promo0 : null, best0 = promoP ?? base;
    const fo = typeof growthFirst === 'function' ? growthFirst({ ...p, price: list }) : null, firstWins = !!fo && fo.price < best0;
    const pay = firstWins ? fo.price : best0, disc = pay < list ? pay : null;
    const term = mo > 1 ? (Math.abs(p.days - 30) <= 1 ? mo + ' мес.' : p.days * mo + ' дн.') : p.days + ' дн.';
    let btn;
    if (!p.price) btn = `<button class="btn" disabled>${cur ? 'Ваш тариф' : 'Бесплатно'}</button>`;
    else if (!BILL.pay) btn = `<button class="btn" disabled>Оплата скоро</button>`;
    else btn = `<button class="btn ${p === pro || cur ? 'pri' : ''}" data-buy="${p.id}">${cur ? 'Продлить' : p.tier < BILL.plan.tier ? 'Перейти' : 'Оплатить'} ${rub(pay)}</button>`;
    return `<div class="plan${p === pro ? ' hot' : ''}${cur ? ' cur' : ''}">${p === pro ? '<span class="tag">Популярный</span>' : ''}
      <div><h3>${esc(p.name)}${cur ? ' <span class="pc-badge">сейчас</span>' : ''}</h3><p>${esc(p.desc || '')}</p></div>
      <div class="price">${p.price ? (disc != null ? `<s>${list}</s>` : '') + rub(pay) + ` <small>/ ${term}</small>` : '0 ₽'}</div>${p.price && mo > 1 ? `<div class="pm-month">≈ ${rub(Math.round(pay / mo))} в месяц${per.off && !firstWins && promoP == null ? ' · −' + per.off + '%' : ''}</div>` : ''}${firstWins ? `<div class="gw-first">${esc(fo.label)}</div>` : ''}
      <ul>${planFeats(p).map((f) => `<li><svg><use href="#i-check"/></svg><span>${esc(f)}</span></li>`).join('')}</ul>${btn}${p.price && typeof growthTrialLink === 'function' ? growthTrialLink(p) : ''}</div>`;
  }).join('');
  $('dbody').innerHTML = `${reason ? `<div class="reason">${esc(reason)}</div>` : ''}${BILL.pay && pmPeriods().length > 1 ? `<div class="pm-per" role="radiogroup" aria-label="Срок оплаты">${pmPeriods().map((x) => { const on = x.months === pmPeriod().months; return `<button type="button" role="radio" aria-checked="${on}" class="${on ? 'on' : ''}" data-per="${x.months}">${pmMonths(x.months)}${x.off ? `<small>−${x.off}%</small>` : ''}</button>`; }).join('')}</div>` : ''}
    ${BILL.plan.until ? `<div class="msgline">Сейчас: <b>${esc(BILL.plan.name)}</b> до ${fmtD(BILL.plan.until)}. Продление добавляет дни к текущему сроку.</div>` : ''}
    ${BILL.methods && [BILL.methods.card, BILL.methods.robokassa, BILL.methods.cispay, BILL.methods.crypto].filter(Boolean).length > 1 ? `<div class="paym" role="radiogroup" aria-label="Способ оплаты"><span>Способ оплаты</span><div class="seg">${BILL.methods.card ? `<button type="button" data-paym="card" aria-checked="${payMethod() === 'card'}">Карта</button>` : ''}${BILL.methods.robokassa ? `<button type="button" data-paym="robokassa" aria-checked="${payMethod() === 'robokassa'}">Зарубежная карта (Visa/MC)</button>` : ''}${BILL.methods.cispay ? `<button type="button" data-paym="cispay" aria-checked="${payMethod() === 'cispay'}">СБП (cISPay)</button>` : ''}${BILL.methods.crypto ? `<button type="button" data-paym="crypto" aria-checked="${payMethod() === 'crypto'}">Криптовалюта</button>` : ''}</div></div>` : ''}
    ${typeof growthTrialCard === 'function' ? growthTrialCard() : ''}
    <div class="plans${BILL.plans.length >= 4 ? ' n4' : ''}">${cards}</div>
    ${typeof growthPlansNote === 'function' ? growthPlansNote() : ''}
    <form class="promo" id="promoF" autocomplete="off"><input id="promoIn" placeholder="Промокод" maxlength="30" value="${esc(PL.promo?.code || '')}"><button class="btn">Применить</button><span class="msgline" id="promoMsg">${PL.promo ? `Скидка ${PL.promo.discount}% применится при оплате` + (BILL.offer?.first && BILL.offer.first.percent > PL.promo.discount ? ` (где скидка первой покупки −${BILL.offer.first.percent}% выгоднее — применится она)` : '') : ''}</span></form>
    <div class="msgline" id="payMsg"></div>
    <p class="pnote">${BILL.pay ? (payMethod() === 'crypto' ? 'Оплата в @CryptoBot: USDT, TON, BTC и другие монеты — сумма пересчитывается из рублей по курсу.' : payMethod() === 'cispay' ? 'Оплата через СБП (cISPay) — откроется страница оплаты, платёж подтверждается в приложении банка.' : payMethod() === 'robokassa' ? 'Оплата зарубежной картой Visa/Mastercard (130+ стран) — сумма спишется в валюте вашей карты.' : 'Оплата картой или через СБП (Platega).') + ' Без автопродления — тариф действует оплаченный срок.' : 'Онлайн-оплата скоро появится — а пока тариф можно получить через <a href="https://t.me/eidevip" target="_blank" rel="noopener">наш Telegram</a>.'} ${BILL.quota.weekly ? WeeklyUI.renew(BILL.quota.ends, true) + '.' : 'Лимиты обновляются в полночь по Москве.'}</p>`;
  $('dbody').querySelectorAll('[data-paym]').forEach((b) => { b.onclick = () => { PL.method = b.dataset.paym; try { localStorage.setItem('premier:paym', PL.method); } catch {} openPlans(reason); }; });
  $('dbody').querySelectorAll('[data-per]').forEach((b) => { b.onclick = () => { PL.months = +b.dataset.per; try { localStorage.setItem('premier:months', PL.months); } catch {} openPlans(reason); }; });
  // воронка: открыл окно тарифов (один раз за визит)
  if (!pmPlansSeen) { pmPlansSeen = true; pmGoal('plans'); memApi('/api/track', { method: 'POST', body: JSON.stringify({ step: 'plans' }) }).catch(() => {}); }
  $('promoF').onsubmit = async (e) => {
    e.preventDefault(); const code = $('promoIn').value.trim(); if (!code) return;
    const say = (t, c = '') => { $('promoMsg').className = 'msgline ' + c; $('promoMsg').textContent = t; };
    try {
      const j = await memApi('/api/billing/promo', { method: 'POST', body: JSON.stringify({ code }) });
      if (j.gift) { PL.promo = null; BILL = j.billing; renderPlan(); renderTop(); openPlans(); toast(`Промокод активирован: ${BILL.plan.name} до ${fmtD(BILL.plan.until)}`, 'ok'); }
      else { PL.promo = j; openPlans(reason); }
    } catch (err) { say(err.message, 'err'); }
  };
}
// платный сброс дневного лимита: модалка с выбором способа оплаты (кнопка в карточке плана)
function openReset() {
  if (BILL?.quota?.weekly) return openLimits();
  if (!BILL) { loadBill().then(() => BILL && openReset()); return; }
  if (!BILL.pay) return;
  dlgW(true); $('dtitle').textContent = 'Сброс дневного лимита'; $('modal').classList.add('on');
  const m = BILL.methods || {};
  const opts = [m.card && `<button type="button" data-paym="card" aria-checked="${payMethod() === 'card'}">Карта</button>`, m.robokassa && `<button type="button" data-paym="robokassa" aria-checked="${payMethod() === 'robokassa'}">Зарубежная карта (Visa/MC)</button>`, m.cispay && `<button type="button" data-paym="cispay" aria-checked="${payMethod() === 'cispay'}">СБП (cISPay)</button>`, m.crypto && `<button type="button" data-paym="crypto" aria-checked="${payMethod() === 'crypto'}">Криптовалюта</button>`].filter(Boolean);
  $('dbody').innerHTML = `<div class="msgline">Сброс возвращает ${resetGives()} текущих суток (по Москве) и обнуляет счётчики запусков Python, сайтов и картинок. Действует сразу после оплаты.</div>
    ${opts.length > 1 ? `<div class="paym" role="radiogroup" aria-label="Способ оплаты"><span>Способ оплаты</span><div class="seg">${opts.join('')}</div></div>` : ''}
    <button class="btn pri" id="resetGo" style="width:100%;margin-top:12px">Сбросить лимит — ${rub(BILL.resetPrice ?? 200)}</button>
    <div class="msgline" id="payMsg"></div>
    <p class="pnote">Без автопродлений. Лимит обновится в полночь по Москве в любом случае.</p>`;
  $('dbody').querySelectorAll('[data-paym]').forEach((b) => { b.onclick = () => { PL.method = b.dataset.paym; try { localStorage.setItem('premier:paym', PL.method); } catch {} openReset(); }; });
  $('resetGo').onclick = () => buyPlan('reset', $('resetGo'));
}
function payMethod() {
  const m = BILL?.methods || {}; const avail = ['card', 'robokassa', 'cispay', 'crypto'].filter((k) => m[k]);
  if (!avail.length) return 'card';
  if (!PL.method) { try { PL.method = localStorage.getItem('premier:paym'); } catch {} }
  return avail.includes(PL.method) ? PL.method : avail[0];
}
async function buyPlan(id, b, o) {
  const method = payMethod(), crypto_ = method === 'crypto';
  // счёт Crypto Bot открываем в новой вкладке (Telegram), а здесь ждём оплату; окно открываем сразу, иначе браузер заблокирует
  const w = crypto_ && !/Telegram/i.test(navigator.userAgent) ? window.open('', '_blank') : null;
  b.disabled = true; const t = b.textContent; b.textContent = crypto_ ? 'Создаю счёт…' : 'Переходим к оплате…';
  try {
    const j = await memApi('/api/pay/create', { method: 'POST', body: JSON.stringify({ plan: id, method, months: id === 'reset' || /^trial/.test(id) ? 1 : pmPeriod().months, qty: id === 'reset' ? ((o && o.qty) || 1) : undefined, now: id === 'reset' ? ((o && o.now) ? 1 : 0) : undefined, promo: id === 'reset' || /^trial/.test(id) ? '' : (PL.promo && (!PL.promo.plan || PL.promo.plan === id) ? PL.promo.code : '') }) });
    if (id !== 'reset') pmGoal('checkout');
    if (method === 'robokassa') { const d = document.createElement('div'); d.style.display = 'none'; d.innerHTML = j.form || ''; document.body.appendChild(d); const f = d.querySelector('form'); if (!f) throw new Error('Не удалось открыть страницу оплаты — попробуйте другой способ'); b.textContent = 'Переходим к оплате…'; f.submit(); return; }
    if (!crypto_) { location.href = j.url; return; }
    if (w) { w.location.href = j.url; } else { location.href = j.url; return; }
    b.textContent = 'Жду оплату…'; const pm = $('payMsg'); if (pm) pm.className = 'msgline';
    if (pm) pm.innerHTML = `Счёт открыт в Crypto Bot. Не видите? <a href="${esc(j.url)}" target="_blank" rel="noopener">Открыть счёт</a>. ${id === 'reset' ? 'Лимит сбросится сам после оплаты.' : 'Тариф включится сам после оплаты.'}`;
    watchPay(j.order, 1200).finally(() => { b.disabled = false; b.textContent = t; });
  }
  catch (err) { if (w) w.close(); b.disabled = false; b.textContent = t; const pm = $('payMsg'); if (pm) { pm.className = 'msgline err'; pm.textContent = err.message; } else toast(err.message, 'bad'); }
}
// ждём подтверждения платежа (возврат со страницы оплаты или счёт в Crypto Bot)
async function watchPay(order, tries = 20) {
  let plan = null;
  for (let i = 0; i < tries; i++) {
    try {
      const j = await (await fetch('/api/pay/check?order=' + encodeURIComponent(order))).json(); plan = j.plan || plan;
      if (j.status === 'CONFIRMED') { if (window.Core) Core.pulse('flash'); if (j.plan !== 'reset' && j.plan !== 'pack') pmGoal('paid'); BILL = j.billing; renderPlan(); renderTop(); if ($('modal').classList.contains('on') && (['Тарифы Premier', 'Сброс дневного лимита'].includes($('dtitle').textContent) || (typeof GWS !== 'undefined' && $('dtitle').textContent === GWS.endTitle))) $('modal').classList.remove('on'); if ((j.plan === 'reset' || j.plan === 'pack') && typeof resetsPaid === 'function') resetsPaid(j); else toast(j.plan === 'reset' ? 'Оплата прошла! Дневной лимит сброшен' : `Оплата прошла! ${BILL.plan.name} активен до ${fmtD(BILL.plan.until)}`, 'ok'); return 'ok'; }
      if (j.status === 'CANCELED') { toast('Платёж отменён или счёт истёк', 'bad'); return 'cancel'; }
    } catch {}
    await new Promise((r) => setTimeout(r, 3000));
  }
  toast(BILL?.quota?.weekly && (plan === 'reset' || plan === 'pack') ? 'Платёж ещё обрабатывается. Покупка зачислится автоматически.' : plan === 'reset' ? 'Платёж ещё обрабатывается — лимит сбросится автоматически' : 'Платёж ещё обрабатывается — тариф включится автоматически'); return 'wait';
}
// возврат со страницы оплаты
(async () => {
  const q = new URLSearchParams(location.search), st = q.get('pay'), order = q.get('order'); if (!st) return;
  history.replaceState(null, '', '/chat');
  if (st === 'fail') { toast('Оплата не прошла — попробуйте ещё раз', 'bad'); return; }
  toast('Проверяю оплату…');
  await watchPay(order);
})();
