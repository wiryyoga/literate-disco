'use strict';
const WeeklyUI = (() => {
  const en = document.documentElement.lang.startsWith('en');
  const locale = en ? 'en-US' : 'ru-RU';
  const num = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const date = new Intl.DateTimeFormat(locale, { timeZone: 'Europe/Moscow', day: 'numeric', month: en ? 'short' : 'long' });
  const time = new Intl.DateTimeFormat(locale, { timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  function renew(ends, sentence = false) {
    if (!Number.isFinite(ends) || ends <= 0) return '';
    const prefix = en ? (sentence ? 'Your limit resets' : 'Resets') : (sentence ? 'Лимит обновится' : 'Обновится');
    return `${prefix} ${date.format(ends)} ${en ? 'at' : 'в'} ${time.format(ends)} ${en ? 'MSK' : 'МСК'}`;
  }
  // A reserve pack may be larger than the plan allowance.
  function share(amount, limit) {
    if (!(limit > 0) || !Number.isFinite(amount)) return '—';
    const pct = 100 * amount / limit;
    return (pct > 0 && pct < 0.01 ? '<' + num.format(0.01) : num.format(pct)) + '%';
  }
  const ofLimit = (amount, limit) => share(amount, limit) + (en ? ' of your limit' : ' лимита');
  const label = en ? 'Plan usage' : 'Расход лимита';
  function spent(q) {
    if (!(q.limit > 0) || !Number.isFinite(q.used)) return '—';
    const pct = Math.min(100, Math.max(0, q.pct ?? Math.floor(100 * q.used / q.limit)));
    return (pct === 0 && q.used > 0 ? '<1' : pct) + '%';
  }
  const usage = q => en ? spent(q) + ' used' : 'Использовано ' + spent(q);
  function details(q) {
    const meter = typeof gwMeter === 'function' ? gwMeter(q.pct, q.state, label, 'lm-meter') : '';
    const extra = (name, n) => n > 0 ? `<div class="lm-extra"><span>${name}</span><b>${ofLimit(n, q.limit)}</b></div>` : '';
    return `<div class="lm-period ${q.state === 'full' ? 'full' : q.state === 'warn' ? 'warn' : 'ok'}">
      <span>${label}</span><b>${spent(q)}</b>
      ${meter}
      <small><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 11h18"/></svg>${renew(q.ends)}</small>
    </div>` +
      extra(en ? 'Ultra gift left' : 'Остаток подарка Ultra', q.giftLeft) +
      extra(en ? 'Referral bonus left' : 'Остаток бонуса за приглашение', q.referralLeft);
  }
  function blocked(ends, resetAvailable) {
    const reason = en ? 'Not enough allowance for this request.' : 'Для этого запроса не хватает лимита.';
    const at = renew(ends);
    return reason + (at ? ' ' + at + '.' : '') + (resetAvailable
      ? (en ? ' You can buy a reset or a reserve pack.' : ' Можно купить сброс или запас.')
      : (en ? ' You can buy a reserve pack.' : ' Можно купить запас.'));
  }
  function resetHelp(rs, limit) {
    const value = ofLimit(rs.amount, limit);
    return en ? `Each new reset restores ${value}.` : `Новый сброс возвращает ${value}.`;
  }
  function landing(ends) {
    const at = renew(ends, true);
    document.querySelector('.tnote').textContent = (at ? at + '. ' : '') + (en
      ? 'Request cost depends on the model and reasoning effort. Multipliers are relative to Free.'
      : 'Цена запроса зависит от модели и глубины рассуждений. Множители считаются от тарифа Free.');
    document.querySelector('#weeklyFree .faq-a').textContent = en
      ? 'Yes. Free needs no card and never expires. It includes chat, Python runs and websites.'
      : 'Да. Тариф Free бесплатный навсегда, карта не нужна. В него входят чат, запуски Python и сайты.';
    document.querySelector('#weeklyRenew .faq-a').textContent = (at ? at + '. ' : '') + (en
      ? 'Check your usage and next reset in the Limits panel in chat. Python, website and image counters reset separately at 00:00 MSK.'
      : 'Расход и дату следующего обновления можно посмотреть в разделе «Лимиты» в чате. Счётчики Python, сайтов и картинок обновляются отдельно в 00:00 МСК.');
    document.querySelector('#weeklyPlans .faq-a').textContent = en
      ? 'Paid plans include a larger allowance, more Python runs and websites, more models and publishing without Premier branding. Cloud computer capacity varies by plan.'
      : 'На платных тарифах выше лимит, доступно больше моделей, запусков Python и сайтов. Публиковать сайты можно без плашки Premier. Объём облачного компьютера зависит от тарифа.';
  }
  return { landing, share, ofLimit, label, spent, renew, usage, details, blocked, resetHelp };
})();
