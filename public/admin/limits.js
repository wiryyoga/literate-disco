// Подсказки администратору: дневные лимиты с весом модели или недельные с явной ценой запроса.
'use strict';
const LIM = (() => {
  const r1 = (x) => Math.round(x * 10) / 10;
  const fmt = (n) => String(n).replace('.', ',');
  const noLimit = (msgs) => msgs == null || msgs === '';
  // процент дневного лимита за один шаг модели: вес / сообщений в день × 100, один знак, не меньше 0,1; null — посчитать не от чего
  const stepPct = (weight, msgs) => (noLimit(msgs) || !(+msgs > 0) || !(+weight > 0) ? null : Math.max(0.1, r1((+weight / +msgs) * 100)));
  // во сколько раз дневной лимит тарифа больше базового (Free): 15, 50, 1,5; null — сравнить не с чем
  const mult = (msgs, base) => { if (noLimit(msgs) || noLimit(base) || !(+base > 0)) return null; const x = +msgs / +base; return x >= 10 ? Math.round(x) : r1(x); };
  const planLook = (msgs, base, isBase, weekly = false) => {
    if (noLimit(msgs)) return 'Без лимита';
    if (isBase) return 'Базовый лимит';
    const x = weekly && base > 0 ? +(msgs / base).toFixed(2) : mult(msgs, base);
    return x == null ? 'Лимит' : 'Лимит ×' + fmt(x);
  };
  // тарифы для подсказки модели: Ultra-модель — тарифы со старым разрешением, обычная — отмеченные; из них платные
  // (модель только на бесплатном — показываем его)
  const modelPlans = (m, plans) => { const av = plans.filter((p) => (m.legacyRestricted ? !!p.ultra : (m.plans || []).includes(p.id))), paid = av.filter((p) => p.price > 0); return paid.length ? paid : av; };
  // подсказка у «Стоимости запроса»: процент за шаг одинаковый для всех тарифов — база дневного лимита Pro
  const stepHint = (weight, plans, all) => {
    if (!(+weight > 0)) return 'Укажите стоимость запроса — от 0,1';
    if (!plans.length) return 'Модель не входит ни в один тариф — пользователи её не видят';
    const lim = plans.filter((p) => !noLimit(p.msgs)), noL = plans.filter((p) => noLimit(p.msgs));
    if (!lim.length) return 'Без лимита на ' + noL.map((p) => p.name).join(', ') + ' — расход пользователю не показывается';
    const base = (all || plans).find((p) => p.id === 'pro' && !noLimit(p.msgs)) || lim[0];
    const x = stepPct(weight, base.msgs);
    let s = 'Пользователь увидит ≈ ' + fmt(x) + '% за шаг — одинаково на ' + lim.map((p) => p.name).join(', ');
    if (noL.length) s += ', без лимита на ' + noL.map((p) => p.name).join(', ');
    if (x > 100) s += '. На ' + base.name + ' дневного лимита не хватит даже на один запрос';
    return s;
  };
  const modelHint = (m, plans, ultraOn) => {
    const available = modelPlans(m, plans);
    const weekly = m.messageCost != null;
    if ((m.messageCost ?? m.weight) === 0) return (weekly ? 'Бесплатная модель не тратит лимит сообщений.' : 'Расход за запрос — 0%. Модель не тратит дневной лимит.') + (available.length ? '' : ' Выберите тариф для доступа.');
    if (m.legacyRestricted) {
      if (!available.length) return 'Модель недоступна. В разделе «Тарифы и оплата» отметьте «Доступ к ранее ограниченным моделям» хотя бы у одного тарифа.';
      if (!ultraOn) return 'Доступ отключён в разделе «Тарифы и оплата». После включения модель будет доступна на тарифах: ' + available.map((p) => p.name).join(', ') + '.';
    }
    const access = m.legacyRestricted ? 'Только для тарифов со старым разрешением. ' : '';
    if (!weekly) return access + stepHint(m.weight, available, plans);
    if (!available.length) return 'Модель не входит ни в один тариф — пользователи её не видят';
    return access + 'Цена без надбавки за рассуждения. Множители для разных уровней настраиваются в карточке модели.';
  };
  // подсказка у «Сообщений в день»: подпись тарифа у пользователя и разброс шага по весам моделей тарифа;
  // процент за шаг — от базового лимита (Pro), одинаково для всех тарифов
  const planHint = (msgs, base, isBase, weights, proMsgs) => {
    const look = 'Пользователь видит «' + planLook(msgs, base, isBase) + '»';
    if (noLimit(msgs)) return look + ' — без процентов и ползунка';
    const free = weights?.includes(0) ? ' · есть модели без списаний' : '';
    if (!(+msgs > 0)) return look + (free || ' · лимит 0: отправить ничего нельзя');
    const b = noLimit(proMsgs) ? msgs : proMsgs, ws = (weights || []).map(Number).filter((w) => w > 0), lo = stepPct(ws.length ? Math.min(...ws) : 1, b), hi = stepPct(ws.length ? Math.max(...ws) : 1, b);
    if (!ws.length && free) return look + free;
    return look + ' · один шаг ' + (ws.length ? '' : 'модели с весом 1 ') + '— ' + (lo === hi ? '' : 'от ' + fmt(lo) + '% до ') + fmt(hi) + '% за запрос, одинаково на всех тарифах' + (hi > 100 ? ' (тяжёлым моделям лимита Pro не хватит)' : '') + free;
  };
  // какую долю дневного лимита возвращает сброс: 100 — весь; null — у тарифа нет лимита
  const resetPct = (resetMsgs, msgs) => (noLimit(msgs) || !(+msgs > 0) || !(+resetMsgs > 0) ? null : Math.min(100, Math.max(1, Math.round((+resetMsgs / +msgs) * 100))));
  // подсказка у сброса: что видит пользователь на тарифах с лимитом — весь дневной лимит или «до N%»
  const resetHint = (resetMsgs, plans) => {
    const full = [], part = new Map();
    for (const p of plans) { const x = resetPct(resetMsgs, p.msgs); if (x == null) continue; if (x >= 100) full.push(p.name); else part.set(x, [...(part.get(x) || []), p.name]); }
    if (!full.length && !part.size) return 'У тарифов нет дневного лимита — сброс возвращать нечего';
    const out = []; if (full.length) out.push('«Сброс возвращает дневной лимит»' + (part.size ? ' — на ' + full.join(', ') : ''));
    for (const [x, names] of part) out.push('«возвращает до ' + x + '% дневного лимита» — на ' + names.join(', '));
    return 'Пользователь видит: ' + out.join('; ');
  };
  return { modelHint, stepPct, fmt, mult, planLook, modelPlans, stepHint, planHint, resetPct, resetHint };
})();
if (typeof module === 'object' && module.exports) module.exports = LIM;
