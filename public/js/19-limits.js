// Premier — клиент: «Лимиты и покупки». Лимит, запас, сбросы с автосбросом, «Мои платежи» с перепроверкой
// оплаты, строка лимита над полем ввода для платных тарифов.
// Один файл для русской и английской версии (язык — по <html lang>).
// Подключается после 15-growth.js: оборачивает growthLimit / growthOut и заменяет окно openReset.
const LM_EN = document.documentElement.lang === 'en';
const lmPl = (n, a, b, c) => (LM_EN ? (n === 1 ? a : b) : n % 10 === 1 && n % 100 !== 11 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? b : c);
const lmNum = (n) => Number(n).toLocaleString(LM_EN ? 'en-US' : 'ru-RU', { maximumFractionDigits: 1 });
const lmRub = (n) => lmNum(n) + ' ₽';
const lmDate = (t) => new Date(t).toLocaleString(LM_EN ? 'en-US' : 'ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const lmDay = (t) => new Date(t).toLocaleDateString(LM_EN ? 'en-US' : 'ru-RU', LM_EN ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'long' });
const lmResets = (n) => lmPl(n, LM_EN ? 'reset' : 'сброс', LM_EN ? 'resets' : 'сброса', 'сбросов');
// «на ≈3 дневных лимита»: размер запаса сервер отдаёт в дневных лимитах пользователя (дробное — «≈3,3 дневного лимита»)
const lmLimits = (x) => (LM_EN ? (x === 1 ? 'daily limit' : 'daily limits') : !Number.isInteger(x) ? 'дневного лимита' : lmPl(x, 'дневной лимит', 'дневных лимита', 'дневных лимитов'));
const LM = LM_EN ? {
  title: 'Limits & purchases', today: 'Daily limit', unl: 'No limit', spent: (p) => p + '% used',
  renew: (loc, inn) => 'Resets at 00:00 Moscow time' + (loc ? ' (' + loc + ' your time)' : '') + ' — in ' + inn + '.',
  reserve: 'Reserve', left: (p) => p + '% left', until: (t) => (t ? 'until ' + lmDay(t) : 'no expiry'),
  reserveNote: (has, t) => 'Used after the daily limit runs out.' + (has ? (t ? ' Valid until ' + lmDay(t) + '.' : ' No expiry.') : ''),
  reserveNew: (d) => 'A new reserve is valid for ' + d + ' ' + lmPl(d, 'day', 'days') + '.',
  offer: (x) => 'Reserve of ≈' + lmNum(x) + ' ' + lmLimits(x),
  resets: 'Limit resets', resetsSub: (n) => n + ' on balance', auto: 'Auto-reset when the limit runs out',
  resetNote: (p) => 'A reset restores ' + (p < 100 ? 'up to ' + p + '% of your daily limit' : 'your daily limit') + ' and clears the Python, sites and images counters. Resets on the balance never expire.',
  useNow: 'Use now', buyReset: (p) => 'Buy a reset — ' + lmRub(p), method: 'Payment method',
  pays: 'My payments', paysNone: 'No payments yet', check: 'Check', checking: 'Checking…', loading: 'Loading…', paysErr: 'Could not load payments',
  st: { PENDING: 'Awaiting payment', CONFIRMED: 'Paid', CANCELED: 'Canceled', CHARGEBACKED: 'Refunded' },
  what: { reset: (q) => 'Limit reset' + (q > 1 ? ' × ' + q : ''), pack: 'Reserve', archive: 'Ultra credits (archived)', team: 'Team plan' },
  barRes: (p) => 'reserve ' + p + '%', barRs: (n) => n + ' ' + lmResets(n),
  barAt: (loc) => 'resets at 00:00 Moscow time' + (loc ? ' (' + loc + ' your time)' : ''), barBtn: 'Limits', barBuy: 'Top up',
  making: 'Creating invoice…', going: 'Redirecting to payment…', waiting: 'Waiting for payment…',
  cryptoOpen: (u) => 'Invoice opened in Crypto Bot. Can’t see it? <a href="' + esc(u) + '" target="_blank" rel="noopener">Open invoice</a>. Everything is credited automatically after payment.',
  paidPack: 'Payment successful! Your reserve is topped up', paidNow: 'Payment successful! Limits reset',
  paidBal: (auto) => 'Payment successful! The reset is on your balance' + (auto ? ' — it will be used automatically when the limit runs out' : ' — use it in “Limits & purchases”'),
  used: 'Limits reset', autoOn: 'Auto-reset is on', autoOff: 'Auto-reset is off', stillPending: 'Payment not received yet — it will be credited automatically as soon as it arrives',
} : {
  title: 'Лимиты и покупки', today: 'Дневной лимит', unl: 'Без лимита', spent: (p) => 'Использовано ' + p + '%',
  renew: (loc, inn) => 'Обновится в 00:00 по Москве' + (loc ? ' (у вас ' + loc + ')' : '') + ' — через ' + inn + '.',
  reserve: 'Запас', left: (p) => 'осталось ' + p + '%', until: (t) => (t ? 'до ' + lmDay(t) : 'без срока'),
  reserveNote: (has, t) => 'Тратится, когда дневной лимит исчерпан.' + (has ? (t ? ' Действует до ' + lmDay(t) + '.' : ' Действует без срока.') : ''),
  reserveNew: (d) => 'Новый запас действует ' + d + ' ' + lmPl(d, 'день', 'дня', 'дней') + '.',
  offer: (x) => 'Запас на ≈' + lmNum(x) + ' ' + lmLimits(x),
  resets: 'Сбросы лимита', resetsSub: (n) => n + ' на балансе', auto: 'Автосброс, когда лимит закончится',
  resetNote: (p) => 'Сброс возвращает ' + (p < 100 ? 'до ' + p + '% дневного лимита' : 'дневной лимит') + ' и обнуляет счётчики Python, сайтов и картинок. Сбросы на балансе не сгорают.',
  useNow: 'Использовать сейчас', buyReset: (p) => 'Купить сброс — ' + lmRub(p), method: 'Способ оплаты',
  pays: 'Мои платежи', paysNone: 'Платежей пока нет', check: 'Проверить', checking: 'Проверяю…', loading: 'Загружаю…', paysErr: 'Не удалось загрузить платежи',
  st: { PENDING: 'Ожидает оплаты', CONFIRMED: 'Оплачен', CANCELED: 'Отменён', CHARGEBACKED: 'Возврат' },
  what: { reset: (q) => 'Сброс лимита' + (q > 1 ? ' × ' + q : ''), pack: 'Запас', archive: 'Ultra-кредиты (архив)', team: 'Командный тариф' },
  barRes: (p) => 'запас ' + p + '%', barRs: (n) => n + ' ' + lmResets(n),
  barAt: (loc) => 'обновится в 00:00 МСК' + (loc ? ' (у вас ' + loc + ')' : ''), barBtn: 'Лимиты', barBuy: 'Докупить',
  making: 'Создаю счёт…', going: 'Переходим к оплате…', waiting: 'Жду оплату…',
  cryptoOpen: (u) => 'Счёт открыт в Crypto Bot. Не видите? <a href="' + esc(u) + '" target="_blank" rel="noopener">Открыть счёт</a>. После оплаты всё зачислится само.',
  paidPack: 'Оплата прошла! Запас пополнен', paidNow: 'Оплата прошла! Лимит сброшен',
  paidBal: (auto) => 'Оплата прошла! Сброс на балансе' + (auto ? ' — спишется сам, когда лимит закончится' : ' — используйте его в «Лимиты и покупки»'),
  used: 'Лимит сброшен', autoOn: 'Автосброс включён', autoOff: 'Автосброс выключен', stillPending: 'Оплата ещё не поступила — зачислится сама, как только придёт',
};
const LM_KEEP_IMAGES = 4;
const lmOpen = () => $('modal').classList.contains('on') && $('dtitle').textContent === LM.title;
const lmMsg = (html, err) => { const m = $('payMsg'); if (m) { m.className = 'msgline' + (err ? ' err' : ''); m.innerHTML = html; } else if (err) toast(String(html), 'bad'); };
const lmLocal = (t) => (typeof gwLocalAt === 'function' ? gwLocalAt(t) : '');
const lmResetAt = () => (typeof gwResetsAt === 'function' ? gwResetsAt() : (BILL && BILL.resetsAt) || Date.now());
const lmDur = (ms) => (typeof gwDur === 'function' ? gwDur(ms) : Math.round(ms / 60000) + ' min');
// полоса лимита — общая с 15-growth.js; cls — где она стоит: в строке над полем ввода или в окне
const lmMeter = (pct, state, label, cls) => (typeof gwMeter === 'function' ? gwMeter(pct, state, label, cls) : '');
function lmWhat(p) {
  if (p.plan === 'reset') return LM.what.reset(p.qty || 1);
  if (p.plan === 'pack') return LM.what.pack;
  if (p.plan === 'credits') return LM.what.archive; // платежи до отмены Ultra-кредитов остаются в истории
  if (p.plan === 'team') return LM.what.team;
  const pl = BILL && BILL.plans ? BILL.plans.find((x) => x.id === p.plan) : null;
  return (pl ? pl.name : p.plan) + (p.months > 1 ? ' · ' + p.months + (LM_EN ? ' mo' : ' мес.') : '');
}

/* ---------- окно «Лимиты и покупки» ---------- */
function costLimits(reason){
 const b=BILL,q=b.quota,en=LM_EN,t=(a,z)=>en?z:a,dt=n=>new Date(n).toLocaleString(en?'en-GB':'ru-RU',{dateStyle:'medium',timeStyle:'short'});
 dlgW(true);$('dtitle').textContent=LM.title;$('modal').classList.add('on');
 $('dbody').innerHTML=`${reason?'<p class="msgline err">'+esc(reason)+'</p>':''}<section class="lm-sec"><div class="lm-use"><span>${esc(b.plan.name)} · ${q.shared?t('Общий лимит команды','Shared team limit'):t('Доступно','Available')}</span><b style="font-size:24px">${q.left}%</b></div>${lmMeter(q.pct+q.held,q.state,LM.today,'lm-meter')}<p>${t('Использовано','Used')}: ${q.pct}% · ${t('В резерве','Reserved')}: ${q.held}%</p><p class="lm-note">${t('Конец периода','Period ends')}: ${dt(q.ends)}</p><p class="lm-note">${t('Расход зависит от стоимости работы модели. Резерв блокируется до подтверждения суммы и не списывается повторно.','Usage reflects model costs. Reservations are held until confirmed, not charged twice.')}</p><button type="button" class="btn" id="costPlans">${t('Тарифы','Plans')}</button></section><section class="lm-sec"><h4>${t('Последние задачи','Recent tasks')}</h4><div id="costRows" aria-live="polite">${t('Загрузка…','Loading…')}</div></section><section class="lm-sec"><h4>${esc(LM.pays)}</h4><div class="lm-pays" id="lmPays"></div></section>`;
 $('costPlans').onclick=()=>openPlans();lmLoadPays();const root=$('costRows');
 memApi('/api/billing/history').then(x=>{root.innerHTML=x.items.map(r=>`<div class="lm-use" style="padding:10px 0;border-bottom:1px solid #8883"><span>${esc(dt(r.at))} · ${esc(r.kind)}${r.pending?' · '+t('Сверка','Pending'):''}</span><b>${r.pct}%</b></div>`).join('')||t('Пока нет расходов','No usage yet')}).catch(()=>{root.textContent=t('История недоступна','History unavailable')});
}
function lmWeeklyResets({ resets: rs, autoReset, pay, quota }) {
  if (!rs.on && !rs.n) return '';
  const { packs = [], price } = rs;
  const next = rs.n ? WeeklyUI.share(rs.nextAmount, quota.limit) : '';
  const saved = next ? `<button type="button" class="btn" id="lmUse">${LM.useNow} · +${esc(next)}</button>` : '';
  const pack = ({ n, pct }) => {
    const total = lmRub(Math.round(n * price * (100 - pct) / 100));
    return `<button type="button" class="lm-pack" data-lmqty="${Number(n)}"${pay ? '' : ' disabled'}><b>${total}</b><span>${lmNum(n)} ${lmResets(n)} · −${lmNum(pct)}%</span></button>`;
  };
  const note = LM_EN ? 'A reset also clears the Python, website and image counters. Saved resets keep their original value and never expire.'
    : 'Сброс также обнуляет счётчики Python, сайтов и картинок. Купленные сбросы сохраняют своё значение и не сгорают.';
  return `<div class="lm-sec"><h4>${LM.resets}<small>${LM.resetsSub(rs.n)}</small></h4>
    <label class="lm-sw"><input type="checkbox" id="lmAuto"${autoReset !== false ? ' checked' : ''}><span>${LM.auto}</span></label>
    <div class="lm-row">${saved}${rs.on ? `<button type="button" class="btn" id="lmBuyReset"${pay ? '' : ' disabled'}>${LM.buyReset(price)}</button>` : ''}</div>
    <p class="lm-note">${rs.on ? esc(WeeklyUI.resetHelp(rs, quota.limit)) + ' ' : ''}${note}</p>
    ${rs.on ? `<div class="lm-packs">${packs.filter(p => p.n > 1).map(pack).join('')}</div>` : ''}</div>`;
}
function lmWeeklyUsage(B) {
  const q = B.quota;
  const plans = gwFree() ? `<button type="button" class="btn" data-gw="plans">${GWS.plans}</button>` : '';
  const free = q.blocked.includes(curModel()?.id) && availableFreeModel()
    ? `<button type="button" class="btn" data-lmfree>${LM_EN ? 'No quota used' : 'Без списаний'}</button>` : '';
  return `<div class="lm-sec">${WeeklyUI.details(q)}
    ${free || plans ? `<div class="lm-row">${free}${plans}</div>` : ''}</div>`;
}

function openLimits(reason) {
  if(BILL?.quota?.metered)return costLimits(reason);
  if (!BILL) { loadBill().then(() => BILL && openLimits(reason)); return; }
  dlgW(true); $('dtitle').textContent = LM.title; $('modal').classList.add('on');
  const B = BILL, q = B.quota, at = lmResetAt(), rv = B.reserve || { has: false, pct: 0, until: null, list: [], offers: [], days: 30 }, rs = B.resets || { n: 0, pct: 100 };
  const offers = (rv.offers || []).filter((o) => q.weekly ? o.n > 0 : o.x != null), list = rv.list || [], m = B.methods || {};
  const offer = o => q.weekly ? '+' + WeeklyUI.share(o.n, q.limit) : LM.offer(o.x);
  const left = x => q.weekly ? WeeklyUI.ofLimit(x.left, q.limit) : LM.left(x.pct);
  const reserveNote = q.weekly
    ? (LM_EN ? 'Reserve covers requests that exceed your remaining allowance. Pack sizes are a percentage of your plan limit.' : 'Запас используется, когда не хватает лимита. Размер пакета указан в процентах от лимита тарифа.')
    : LM.reserveNote(rv.has, rv.until);
  const opts = [m.card && ['card', LM_EN ? 'Card' : 'Карта'], m.robokassa && ['robokassa', LM_EN ? 'Foreign card' : 'Зарубежная карта'], m.cispay && ['cispay', LM_EN ? 'SBP' : 'СБП'], m.crypto && ['crypto', LM_EN ? 'Crypto' : 'Криптовалюта']].filter(Boolean);
  $('dbody').innerHTML = (reason ? '<div class="msgline err">' + esc(reason) + '</div>' : '') +
    (q.weekly ? lmWeeklyUsage(B) :
    '<div class="lm-sec"><div class="lm-use' + (!q.unlimited && q.state === 'full' ? ' out' : '') + '"><span>' + esc(LM.today) + '</span><b>' + esc(q.unlimited ? LM.unl : LM.spent(q.pct)) + '</b></div>' +
    (q.unlimited ? '' : lmMeter(q.pct, q.state, LM.today, 'lm-meter') + '<p class="lm-note">' + esc(LM.renew(lmLocal(at), lmDur(at - Date.now()))) + '</p>') + '</div>') +
    (rv.has || offers.length ? '<div class="lm-sec"><h4>' + esc(LM.reserve) + (rv.has ? '<small>' + esc(LM.left(rv.pct)) + '</small>' : '') + '</h4>' +
      (rv.has ? lmMeter(rv.pct, 'ok', LM.reserve, 'lm-meter') : '') +
      (list.length > (q.weekly ? 0 : 1) ? '<div class="lm-have">' + list.map((x) => '<span>' + esc(left(x) + ' · ' + LM.until(x.until)) + '</span>').join('') + '</div>' : '') +
      '<p class="lm-note">' + esc(reserveNote) + '</p>' +
      (offers.length ? '<div class="lm-packs">' + offers.map((o) => '<button type="button" class="lm-pack" data-lmpack="' + esc(o.id) + '"' + (q.weekly && !B.pay ? ' disabled' : '') + ' aria-label="' + esc(offer(o) + ' — ' + lmRub(o.price)) + '"><b>' + esc(lmRub(o.price)) + '</b><span>' + esc(offer(o)) + '</span></button>').join('') + '</div>' +
        '<p class="lm-note">' + esc(LM.reserveNew(rv.days || 30)) + '</p>' : '') + '</div>' : '') +
    (q.weekly ? lmWeeklyResets(B) :
    '<div class="lm-sec"><h4>' + esc(LM.resets) + '<small>' + esc(LM.resetsSub(rs.n || 0)) + '</small></h4>' +
      '<label class="lm-sw"><input type="checkbox" id="lmAuto"' + (B.autoReset !== false ? ' checked' : '') + '><span>' + esc(LM.auto) + '</span></label>' +
      '<div class="lm-row">' + (rs.n > 0 ? '<button type="button" class="btn" id="lmUse">' + esc(LM.useNow) + '</button>' : '') +
      '<button type="button" class="btn" id="lmBuyReset">' + esc(LM.buyReset(B.resetPrice != null ? B.resetPrice : 200)) + '</button></div>' +
      '<p class="lm-note">' + esc(LM.resetNote(rs.pct != null ? rs.pct : 100)) + '</p></div>') +
    (q.weekly && !B.pay ? '<p class="lm-note lm-offline">' + (LM_EN ? 'Online payments are unavailable.' : 'Онлайн-оплата недоступна.') + '</p>' : '') +
    (opts.length > 1 ? '<div class="paym" role="radiogroup" aria-label="' + esc(LM.method) + '"><span>' + esc(LM.method) + '</span><div class="seg">' + opts.map(([k, t]) => '<button type="button" data-lmpaym="' + k + '" aria-checked="' + (payMethod() === k) + '">' + esc(t) + '</button>').join('') + '</div></div>' : '') +
    '<div class="msgline" id="payMsg"></div>' +
    '<div class="lm-sec"><h4>' + esc(LM.pays) + '</h4><div class="lm-pays" id="lmPays"><div class="p-skel" role="status" aria-busy="true"><span class="p-sr">' + esc(LM.loading) + '</span><i></i><i></i></div></div></div>';
  const body = $('dbody');
  body.querySelectorAll('[data-lmpaym]').forEach((b) => { b.onclick = () => { PL.method = b.dataset.lmpaym; try { localStorage.setItem('premier:paym', PL.method); } catch {} openLimits(); }; });
  body.querySelectorAll('[data-lmpack]').forEach((b) => { b.onclick = () => lmBuy('pack', b, { pack: b.dataset.lmpack }); });
  body.querySelectorAll('[data-lmqty]').forEach(b => { b.onclick = () => lmBuy('reset', b, { qty: Number(b.dataset.lmqty) }); });
  const free = body.querySelector('[data-lmfree]');
  if (free) free.onclick = () => { $('modal').classList.remove('on'); openFreeModels(); };
  if ($('lmBuyReset')) $('lmBuyReset').onclick = () => lmBuy('reset', $('lmBuyReset'), { qty: 1 });
  const use = $('lmUse'); if (use) use.onclick = async () => {
    use.disabled = true;
    try { const j = await memApi('/api/billing/resets/use', { method: 'POST', body: '{}' }); BILL = j.billing; toast(LM.used, 'ok'); lmRefresh(); }
    catch (e) { use.disabled = false; lmMsg(esc(e.message), true); }
  };
  if ($('lmAuto')) $('lmAuto').onchange = async (e) => {
    const on = e.target.checked;
    try { const j = await memApi('/api/billing/auto-reset', { method: 'POST', body: JSON.stringify({ on }) }); BILL = j.billing; if (BILL.quota.weekly) renderPlan(); toast(on ? LM.autoOn : LM.autoOff); }
    catch (err) { e.target.checked = !on; lmMsg(esc(err.message), true); }
  };
  lmLoadPays();
}
function lmRefresh() { if (typeof renderPlan === 'function') renderPlan(); if (typeof renderTop === 'function') renderTop(); if (typeof growthLimit === 'function') growthLimit(); if (lmOpen()) openLimits(); }

/* ---------- мои платежи: последние 15, ожидающий можно перепроверить ---------- */
async function lmLoadPays() {
  const box = $('lmPays'); if (!box) return;
  let list;
  try { list = (await memApi('/api/billing/payments')).payments || []; } catch { box.innerHTML = '<p class="lm-note">' + esc(LM.paysErr) + '</p>'; return; }
  if (!$('lmPays')) return;
  if (!list.length) { box.innerHTML = '<p class="lm-note">' + esc(LM.paysNone) + '</p>'; return; }
  const cls = { CONFIRMED: 'ok', PENDING: 'wait', CANCELED: 'bad', CHARGEBACKED: 'bad' };
  box.innerHTML = list.map((p) => '<div class="lm-pay"><div><b>' + esc(lmWhat(p)) + '</b><small>' + esc(lmDate(p.created) + ' · ' + lmRub(p.amount || 0)) + '</small></div>' +
    '<span class="lm-st ' + (cls[p.status] || '') + '">' + esc(LM.st[p.status] || p.status) + '</span>' +
    (p.status === 'PENDING' ? '<button type="button" class="btn" data-lmcheck="' + esc(p.order) + '">' + esc(LM.check) + '</button>' : '') + '</div>').join('');
  box.querySelectorAll('[data-lmcheck]').forEach((b) => { b.onclick = () => lmCheck(b.dataset.lmcheck, b); });
}
async function lmCheck(order, b) {
  b.disabled = true; b.textContent = LM.checking;
  try {
    const j = await (await fetch('/api/pay/check?order=' + encodeURIComponent(order))).json();
    if (j.status === 'CONFIRMED') { if (j.billing) BILL = j.billing; if (j.plan === 'reset' || j.plan === 'pack') resetsPaid(j); else { toast(LM_EN ? 'Payment successful!' : 'Оплата прошла!', 'ok'); lmRefresh(); } return; }
    if (j.status === 'PENDING') toast(LM.stillPending);
    lmLoadPays();
  } catch (e) { b.disabled = false; b.textContent = LM.check; lmMsg(esc(e.message), true); }
}

/* ---------- покупка запаса или сброса (как buyPlan в 13-billing.js, но со своим телом запроса) ---------- */
async function lmBuy(plan, b, extra) {
  const method = payMethod(), cr = method === 'crypto';
  const w = cr && !/Telegram/i.test(navigator.userAgent) ? window.open('', '_blank') : null;
  b.disabled = true; const t = b.innerHTML; b.textContent = cr ? LM.making : LM.going;
  try {
    const j = await memApi('/api/pay/create', { method: 'POST', body: JSON.stringify({ plan, method, ...extra }) });
    if (method === 'robokassa') { const d = document.createElement('div'); d.style.display = 'none'; d.innerHTML = j.form || ''; document.body.appendChild(d); const f = d.querySelector('form'); if (!f) throw new Error(LM_EN ? 'Could not open the payment page — try another method' : 'Не удалось открыть страницу оплаты — попробуйте другой способ'); f.submit(); return; }
    if (!cr) { location.href = j.url; return; }
    if (w) w.location.href = j.url; else { location.href = j.url; return; }
    b.textContent = LM.waiting; lmMsg(LM.cryptoOpen(j.url));
    watchPay(j.order, 1200).finally(() => { b.disabled = false; b.innerHTML = t; if (lmOpen()) lmLoadPays(); });
  } catch (e) { if (w) w.close(); b.disabled = false; b.innerHTML = t; lmMsg(esc(e.message), true); }
}

// оплата сброса или запаса подтверждена (watchPay в 13-billing.js и «Проверить» здесь)
function resetsPaid(j) {
  if (j.plan === 'pack') toast(LM.paidPack, 'ok');
  else if (j.usedNow) toast(LM.paidNow, 'ok');
  else toast(LM.paidBal(!BILL || BILL.autoReset !== false), 'ok');
  lmRefresh();
}

/* ---------- строка лимита над полем ввода для платных тарифов (Free — в 15-growth.js) ---------- */
function lmBar() {
  const el = $('gwBar'); if (!el || !BILL || !BILL.quota || (typeof gwFree === 'function' && gwFree())) return;
  const q = BILL.quota, rv = BILL.reserve || {}, rs = (BILL.resets && BILL.resets.n) || 0;
  const choice = gwFreeChoice(q);
  if (q.unlimited && !rv.has && !rs && !choice) return;
  const used = q.unlimited ? '' : LM.spent(q.pct);
  const rest = [rv.has ? LM.barRes(rv.pct) : '', rs ? LM.barRs(rs) : '', q.unlimited ? '' : LM.barAt(lmLocal(lmResetAt()))].filter(Boolean).join(' · ');
  el.innerHTML = choice + '<div class="gw-left' + (q.out ? ' out' : !q.unlimited && q.state !== 'ok' ? ' low' : '') + '">' + (q.unlimited ? '' : lmMeter(q.pct, q.state, LM.today)) +
    '<span class="gw-txt" data-core-tip="' + esc([used, rest].filter(Boolean).join(' · ')) + '">' + (used ? '<b>' + esc(used) + '</b>' + (rest ? ' · ' : '') : '') + esc(rest) + '</span><button type="button" data-lm="open">' + esc(q.out ? LM.barBuy : LM.barBtn) + '</button></div>';
  el.hidden = false;
}

let lmRollover;
function lmWeeklyBar(B) {
  const el = $('gwBar'); if (!el) return;
  const q = B.quota, free = gwFree();
  const blocked = q.used >= q.limit;
  const low = !blocked && q.left <= (CFG?.growth?.warnPct ?? B.warnPct ?? 20);
  const note = WeeklyUI.renew(q.ends);
  const labels = [note, B.reserve?.has ? LM.reserve + ': ' + WeeklyUI.ofLimit(B.reserve.left, q.limit) : '', B.resets?.n ? LM.barRs(B.resets.n) : ''].filter(Boolean);
  let warning = gwFreeChoice(q), hidden = false;
  try { hidden = localStorage.getItem('premier:warn-hide') === gwToday(); } catch {}
  if (low && free && !warning && !hidden) {
    warning = `<div class="gw-warn" role="status"><span>${LM_EN ? 'You’re close to your limit.' : 'Лимит почти исчерпан.'}</span><button type="button" class="btn pri" data-gw="plans">${GWS.plans}</button><button type="button" class="gw-x" data-gw="hide" aria-label="${GWS.hide}">×</button></div>`;
  }
  const st = free && gwStartOffer();
  el.innerHTML = warning + `<div class="gw-left lm-week${blocked ? ' out' : low ? ' low' : ''}">
    ${lmMeter(q.pct, q.state, WeeklyUI.label)}
    <div class="gw-txt" data-core-tip="${esc(labels.join(' · '))}"><b>${esc(WeeklyUI.usage(q))}</b><span>${note}</span></div>
    ${st ? `<button type="button" data-gw="start-trial">${esc(GWS.stBar)}</button>` : ''}
    <button type="button" data-lm="open">${blocked ? LM.barBuy : LM.barBtn}</button></div>`;
  el.hidden = false;
  clearTimeout(lmRollover);
  const wait = q.ends - Date.now();
  if (wait > 0) lmRollover = setTimeout(async () => {
    await loadBill();
    if (lmOpen()) openLimits();
    else if ($('accPlans') && $('modal').classList.contains('on')) accTab('plan');
  }, wait + 500);
}

(function lmInit() {
  if (typeof growthLimit === 'function') { const gl = growthLimit; growthLimit = function () {
    if (BILL?.quota?.weekly) return lmWeeklyBar(BILL);
    if(BILL?.quota?.metered){const el=$('gwBar');if(!el)return;const q=BILL.quota;el.hidden=false;
      // Preserve the actual button across blur, keyboard resize and billing updates on touch screens.
      let slot = el.querySelector('[data-cost-bar]');
      if(!slot){el.innerHTML=`<div class="gw-left" data-cost-bar><span style="display:contents"></span><button type="button" data-lm="open">${esc(LM.barBtn)}</button></div>`;slot=el.firstElementChild;}
      slot.firstElementChild.innerHTML=`${lmMeter(Math.min(100,q.pct+q.held),q.state,LM.today)}<span class="gw-txt"><b>${LM_EN?'Available':'Доступно'} ${q.left}%</b> · ${LM_EN?'until':'до'} ${esc(new Date(q.ends).toLocaleDateString(LM_EN?'en-GB':'ru-RU'))}</span>`;return;}
    gl.apply(this, arguments); lmBar(); }; }
  // лимит исчерпан на платном тарифе: вместо окна тарифов — «Лимиты и покупки» (запас, сброс, автосброс)
  if (typeof growthOut === 'function') { const go = growthOut; growthOut = function (j) { if (j?.weekly || BILL?.quota?.weekly) return openLimits(j?.error); if(BILL?.quota?.metered)return costLimits(j?.error); if (typeof gwFree === 'function' && !gwFree()) return openLimits(j && j.error); return go.apply(this, arguments); }; }
  openReset = function () { openLimits(); };
  if (typeof BILL !== 'undefined' && BILL?.quota?.weekly) lmWeeklyBar(BILL);
  // старые картинки истории заново не отправляем (сервер делает то же): запрос легче и не упирается в лимит прокси 45 МБ
  if (typeof buildHistory === 'function') {
    const bh = buildHistory;
    buildHistory = function () {
      const list = bh.apply(this, arguments);
      try {
        let seen = 0;
        for (let i = list.length - 1; i >= 0; i--) {
          const c = list[i] && list[i].content; if (!Array.isArray(c) || !c.some((p) => p && p.type === 'image_url')) continue;
          if (++seen <= LM_KEEP_IMAGES) continue;
          const text = c.filter((p) => p && p.type === 'text').map((p) => p.text).join('\n');
          list[i] = { ...list[i], content: (text ? text + '\n' : '') + (LM_EN ? '[image from earlier in the chat]' : '[картинка из ранней части чата]') };
        }
      } catch {}
      return list;
    };
  }
  // A virtual-keyboard resize can retarget the synthesized mobile click to .main.
  // Use the original touch target only for a stationary, single-finger tap.
  let quotaTap;
  document.addEventListener('touchstart', e=>{
    const b=e.target.closest?.('[data-cost-bar] [data-lm="open"], .lm-week [data-lm="open"]');
    const a=e.touches[0];quotaTap=b&&e.touches.length===1?{b,x:a.clientX,y:a.clientY,id:a.identifier}:null;
  },{passive:true,capture:true});
  document.addEventListener('touchcancel',()=>{quotaTap=null},true);
  document.addEventListener('touchend', e=>{
    const t=quotaTap,a=e.changedTouches[0];quotaTap=null;
    if(!t||!a||!e.cancelable||!t.b.isConnected||a.identifier!==t.id||Math.hypot(a.clientX-t.x,a.clientY-t.y)>10)return;
    e.preventDefault();openLimits();
  },{passive:false,capture:true});
  document.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('[data-lm]'); if (b && b.dataset.lm === 'open') openLimits(); });
})();
