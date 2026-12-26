// Раздел «API»: запросы разработчиков, модели и клиенты, крупнейшие пользователи, ошибки и все ключи.
'use strict';
(() => {
  let days = 7, kq = '', kpage = 1;
  R.api = async () => {
    const el = $('view');
    const j = await api('/api/admin/apistats?days=' + days);
    if (!el.isConnected) return;
    $('vact').innerHTML = `<div class="seg" id="apiPer">${[[1, 'Сегодня'], [7, '7 дней'], [30, '30 дней']].map(([d, t]) => `<button data-d="${d}" class="${d === days ? 'on' : ''}">${t}</button>`).join('')}</div><label class="switch" data-core-tip="Доступ к API для пользователей"><input type="checkbox" id="apiOpenT"${j.open ? ' checked' : ''}${can('api.edit') ? '' : ' disabled'}><i></i><span style="font-size:var(--core-fs-2)">API ${j.open ? 'открыт' : 'закрыт'}</span></label>`;
    $('apiPer').onclick = (e) => { const b = e.target.closest('[data-d]'); if (b) { days = +b.dataset.d; R.api(); } };
    $('apiOpenT').onchange = async (e) => { try { await post('/api/admin/api', { open: e.target.checked }); toast(e.target.checked ? 'API открыт' : 'API закрыт — новые запросы получат отказ', 'ok'); e.target.parentElement.querySelector('span').textContent = 'API ' + (e.target.checked ? 'открыт' : 'закрыт'); } catch (er) { e.target.checked = !e.target.checked; fail()(er); } };
    const t = j.total, errPct = t.req ? (t.errs / t.req) * 100 : null;
    const bars = (list, label, val, max = Math.max(1, ...list.map((x) => x.n))) => list.length ? `<div class="bars">${list.map((x) => `<div class="bar-row"><span class="ell" tabindex="0" data-core-tip="${esc(label(x))}">${esc(label(x))}</span><div class="track"><i style="width:${(x.n / max) * 100}%"></i></div><b>${val(x)}</b></div>`).join('')}</div>` : emptyBox('Запросов не было', '', 'code');
    el.innerHTML = `
      <div class="grid g4 mb">${[['Запросов', num(t.req), `${num(t.users)} ${plural(t.users, 'пользователь', 'пользователя', 'пользователей')}`], ['Ошибок', `<span class="${errPct > 5 ? 'bad-t' : ''}">${pctf(errPct)}</span>`, `${num(t.errs)} шт.`], ['Списано сообщений', num(t.cost, 1), `${compact(t.tin)} → ${compact(t.tout)} токенов`], ['Скорость', msf(t.ms), `первый токен ${msf(t.ttft)}`]].map(([a, b, c]) => `<div class="kpi core-glass core-glass--far core-glass--work"><small>${a}</small><b>${b}</b><div class="meta">${c}</div></div>`).join('')}</div>
      <div class="card core-glass core-glass--far core-glass--work core-pane"><div class="chead"><div><h2>Запросы ${days === 1 ? 'по часам' : 'по дням'}</h2><div class="sub">Активных ключей: ${num(j.keys.active)} из ${num(j.keys.total)}</div></div><div class="legend"><span><i style="background:var(--core-chart-1)"></i>Запросы</span><span><i style="background:var(--core-bad)"></i>Ошибки</span></div></div><div id="apiChart"></div></div>
      <div class="grid g3 mb">
        <div class="card core-glass core-glass--far core-glass--work core-pane" style="margin:0"><h2>Модели</h2><div class="sub">Запросы и средняя скорость</div>${bars(j.byModel, (x) => x.model || '—', (x) => `${num(x.n)}${x.e ? ` <span class="bad-t" style="font-weight:400">· ${num(x.e)} ош.</span>` : ''}`)}</div>
        <div class="card core-glass core-glass--far core-glass--work core-pane" style="margin:0"><h2>Программы</h2><div class="sub">Cursor, Codex, Claude Code и другие</div>${bars(j.byClient, (x) => x.client, (x) => num(x.n))}</div>
        <div class="card core-glass core-glass--far core-glass--flat core-pane tight" style="margin:0"><div class="chead"><div><h2>Больше всех</h2><div class="sub">По числу запросов</div></div></div><div id="apiTop"></div></div>
      </div>
      <div class="card core-glass core-glass--far core-glass--flat core-pane tight"><div class="chead"><div><h2>Последние ошибки</h2></div></div><div id="apiErr"></div></div>
      <div class="card core-glass core-glass--far core-glass--flat core-pane tight"><div class="chead"><div><h2>Все API-ключи</h2><div class="sub">Отзыв ключа сразу останавливает программы, которые им пользуются</div></div><label class="inp-ico" style="width:260px">${I('search')}<input class="inp sm" id="kq" placeholder="Название, пользователь, IP" value="${esc(kq)}"></label></div><div id="apiKeys"></div></div>`;
    if(can('api.edit'))void telegramPanel(el);
    const ser = days === 1 ? j.hours : j.series;
    chart($('apiChart'), { labels: ser.map((x) => (days === 1 ? x.h : x.d)), xFmt: days === 1 ? (h) => String(h).padStart(2, '0') + ':00' : dayLabel, type: 'bar', height: 220, series: [{ name: 'Запросы', data: ser.map((x) => x.n), color: 'var(--core-chart-1)' }, { name: 'Ошибки', data: ser.map((x) => x.e), color: 'var(--core-bad)' }] });
    $('apiTop').innerHTML = tableHTML({ rows: j.top, key: 'uid', empty: 'Запросов не было', emptyIcon: 'code', cols: [{ t: 'Пользователь', render: (x) => `<b>${esc(x.login || x.uid)}</b>` }, { t: 'Запросов', cls: 'r', render: (x) => num(x.n) }, { t: 'Сообщ.', cls: 'r', render: (x) => num(x.cost, 1) }] });
    bindTable($('apiTop'), { rows: j.top, key: 'uid', onRow: (x) => go('users', x.uid) });
    $('apiErr').innerHTML = tableHTML({ rows: j.errors.map((x, i) => ({ ...x, i })), key: 'i', click: false, empty: 'Ошибок нет — всё работает', emptyIcon: 'check', cols: [
      { t: 'Когда', render: (x) => `<span tabindex="0" data-core-tip="${esc(dtt(x.at))}">${ago(x.at)}</span>` }, { t: 'Пользователь', render: (x) => `<a href="#users/${esc(x.uid)}">${esc(x.login || x.uid)}</a>` }, { t: 'Модель', render: (x) => esc(x.model || '—') },
      { t: 'Код', render: (x) => `<span class="badge bad">${x.status || '—'}</span>` }, { t: 'Ошибка', cls: 'wrap', render: (x) => `<span class="muted" style="font-size:var(--core-fs-1)">${esc(String(x.err || '').slice(0, 200))}</span>` }, { t: 'Программа', render: (x) => esc(x.client || '—') }] });
    $('kq').oninput = debounce(() => { kq = $('kq').value.trim(); kpage = 1; keys(); }, 250);
    keys();
  };
  async function telegramPanel(view){
    const box=document.createElement('section');
    box.className='card core-glass core-glass--far core-glass--work core-pane';
    view.prepend(box);box.textContent='Telegram · Проверяем настройки…';
    const url='/api/admin/telegram-api';
    function render(s){
      const info=s.configured?'Каналы проверены':!s.token?'Задайте PREMIER_TG_API_BOT_TOKEN на сервере':!s.bot?'Нет связи с ботом':!s.channels.length?'Добавьте хотя бы один канал':'Проверьте права бота';
      box.innerHTML=`<div class="chead"><div><h2>Telegram · Доступ к API</h2><div class="sub">${s.bot?'@'+esc(s.bot)+' · ':''}${info}</div></div><button class="btn sm" id="tgRefresh">Обновить</button></div>
        <div class="sub">Привязано: ${s.stats.linked} · Последняя проверка успешна: ${s.stats.confirmed} · Нет подписки: ${s.stats.missing} · Попыток повторной привязки: ${s.conflicts}</div>
        <div class="sub">${s.polling?'Бот получает события':'Ожидание связи с ботом'}${s.site?'':' · Укажите PUBLIC_URL с HTTPS для кнопки возврата'}</div>
        <details id="tgOptions" ${s.configured?'':'open'} style="margin-top:16px"><summary style="cursor:pointer">Обязательные каналы и интервал</summary>
          <p class="muted">Проверка обязательна на всех тарифах, включая старые ключи. Назначьте бота администратором каждого канала. Для закрытого канала укажите числовой ID и действующую ссылку. Сохранение сбросит результаты прошлых проверок.</p>
          <div id="tgList"></div>
          <button id="tgAdd" class="btn sm">+ Канал</button>
          <p><label>Повторная проверка при активности, сек. <input class="core-input" style="width:100px" type="number" min="15" max="300" id="tgSeconds" value="${s.seconds}"></label></p>
          <button class="btn primary" id="tgSave" ${s.bot?'':'disabled'}>Проверить и сохранить</button>
        </details>
        ${can('admins.manage')?'<details style="margin-top:12px"><summary style="cursor:pointer">Восстановление доступа</summary><p class="muted">Если пользователь потерял доступ к Telegram, проверьте его личность. Сброс удалит привязку и навсегда отзовёт все его API-ключи.</p><input class="core-input" id="tgLogin" placeholder="Логин Premier" aria-label="Логин Premier" style="max-width:240px"><button class="btn danger" id="tgReset">Сбросить привязку</button></details>':''}`;
      const list=$('tgList');
      function add(c={}){
        if(list.children.length>=8)return toast('Максимум 8 каналов','err');
        const line=document.createElement('div');line.style.cssText='display:flex;flex-wrap:wrap;gap:8px;margin:12px 0;align-items:center';
        line.innerHTML=`<input class="core-input" style="flex:1 1 150px;min-width:0" aria-label="Канал" placeholder="@channel или -100…"><input class="core-input" aria-label="Приглашение" style="flex:2 1 180px;min-width:0" placeholder="Ссылка для закрытого канала"><button class="btn sm danger">Удалить</button>`;
        const [id,link,remove]=line.children;id.value=c.id||'';link.value=c.url||'';remove.onclick=()=>line.remove();
        id.oninput=()=>{link.value=''};if(c.title){const name=document.createElement('b');name.textContent=c.title;name.style.cssText='flex-basis:100%;overflow-wrap:anywhere';line.prepend(name)}list.append(line);
      }
      (s.channels.length?s.channels:[{}]).forEach(add);$('tgAdd').onclick=()=>add();
      $('tgRefresh').onclick=()=>load();
      $('tgSave').onclick=async e=>{
        const btn=e.currentTarget;btn.disabled=true;
        const channels=[...list.children].map(line=>{const [id,url]=line.querySelectorAll('input');return {id:id.value.trim(),url:url.value.trim()}});
        try{const data=await post(url,{channels,seconds:Number($('tgSeconds').value),rev:s.rev});if(box.isConnected)render(data);toast('Telegram: каналы проверены и сохранены','ok')}
        catch(err){toast(err.message,'err')}finally{btn.disabled=false}
      };
      if($('tgReset'))$('tgReset').onclick=async()=>{
        const login=$('tgLogin').value.trim();if(!login)return;
        if(!await confirmBox('Отвязать Telegram?','Все API-ключи пользователя '+login+' будут отозваны без возможности восстановления.',{danger:true,ok:'Отвязать и отозвать'}))return;
        try{const data=await post('/api/admin/telegram-reset',{login,confirm:true});if(box.isConnected){render(data);keys()}toast('Привязка сброшена','ok')}catch(err){toast(err.message,'err')}
      };
    }
    async function load(){try{const s=await api(url);if(box.isConnected)render(s)}catch(err){box.textContent=err.message}}
    await load();
  }
  async function keys() {
    const j = await api('/api/admin/apikeys' + qstr({ q: kq, page: kpage }));
    if (!$('apiKeys')) return;
    $('apiKeys').innerHTML = tableHTML({ rows: j.items, click: false, empty: kq ? 'Ничего не найдено' : 'Ключей пока нет', emptyIcon: 'key', cols: [
      { t: 'Ключ', render: (k) => `<b>${esc(k.name)}</b><div class="dim mono" style="font-size:var(--core-fs-1)">${esc(k.hint)}</div>` },
      { t: 'Пользователь', render: (k) => `<a href="#users/${esc(k.uid)}">${esc(k.login || k.uid)}</a>` },
      { t: 'Ограничения', render: (k) => [k.models ? `${k.models.length} мод.` : '', k.ips ? `${k.ips.length} IP` : '', k.expires ? `до ${dt(k.expires)}` : ''].filter(Boolean).join(' · ') || '<span class="dim">нет</span>' },
      { t: 'Сегодня', cls: 'r', render: (k) => num(k.today) },
      { t: 'Использован', render: (k) => (k.last_used ? `${ago(k.last_used)}<div class="dim" style="font-size:var(--core-fs-1)">${esc(k.last_client || '')} ${esc(k.last_ip || '')}</div>` : '<span class="dim">никогда</span>') },
      { t: 'Создан', render: (k) => dt(k.created) },
      { t: '', cls: 'r', render: (k) => (can('api.edit') ? `<button class="btn sm danger" data-kr="${esc(k.id)}">Отозвать</button>` : '') }] }) + pagerHTML({ ...j, pages: Math.max(1, Math.ceil(j.total / j.size)), sizes: [50] });
    bindPager($('apiKeys'), (p) => { kpage = p; keys(); }, () => {});
    $('apiKeys').onclick = async (e) => {
      const b = e.target.closest('[data-kr]'); if (!b) return;
      const k = j.items.find((x) => x.id === b.dataset.kr);
      if (!(await confirmBox(`Отозвать ключ «${k.name}»?`, `Владелец: ${k.login || k.uid}. Программы с этим ключом сразу перестанут работать.`, { danger: true, ok: 'Отозвать' }))) return;
      try { await post(`/api/admin/apikeys/${encodeURIComponent(k.id)}/revoke`); toast('Ключ отозван', 'ok'); keys(); } catch (er) { fail()(er); }
    };
  }
})();
