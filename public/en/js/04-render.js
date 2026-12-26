// Premier — клиент: render (общие переменные — в 01-core.js; файлы подключаются по порядку в chat.html)
/* ---------- render ---------- */
function renderSide() {
  $('projects').innerHTML = S.projects.map((p) => `<button class="item ${S.proj === p.id ? 'on' : ''}" data-p="${p.id}"><svg><use href="#i-folder"/></svg><span>${esc(p.name)}</span><span class="gear" data-pset="${p.id}" role="button" aria-label="Project settings" data-core-tip="Project settings"><svg><use href="#i-gear"/></svg></span></button>`).join('');
  chatLibrary.list();
  requestAnimationFrame(placeHL);
  $('side').classList.toggle('closed', !S.side && !mobile());
  $('openSide').hidden = S.side && !mobile();
}
function placeHL() {
  const hl = $('hl'), on = $('side').querySelector('.clist .item.on');
  if (!on || !on.offsetHeight) { hl.style.opacity = 0; return; }
  hl.style.transform = `translateY(${on.offsetTop}px)`; hl.style.height = on.offsetHeight + 'px'; hl.style.opacity = 1;
  if (hl.classList.contains('noanim')) requestAnimationFrame(() => hl.classList.remove('noanim'));
}
function renderTop() {
  composerDrafts.sync();
  const m = curModel();
  PremierLogos.paint($('mcore'),m);
  $('mname').textContent = m ? m.name : (MODELS.length ? 'Choose a model' : 'No models');
  $('mtier').innerHTML = ''; 
  const option = x => `<button type="button" class="opt ${x.id === S.model ? 'on' : ''}${locked(x) ? ' locked' : ''}" data-m="${esc(x.id)}" role="menuitemradio" aria-checked="${x.id === S.model}">${PremierLogos.html(x)}<div><b>${esc(x.name)}${locked(x) ? ` <span class="lockt">${esc(tierName(x))}</span>` : ''}</b></div><svg class="ck"><use href="#i-check"/></svg></button>`;
  if (typeof chatEffortUI !== 'undefined') chatEffortUI.render(m,option);
  else $('menu').innerHTML = MODELS.map(option).join('');
  if (typeof growthLimit === 'function') growthLimit();
  const c = cur(), p = S.projects.find((x) => x.id === (c ? c.proj : S.proj));
  if (typeof chatLibrary !== 'undefined') chatLibrary.heading(c, p);
  $('ptag').textContent = p && !c ? 'in project “' + p.name + '»' : '';
  if (typeof growthTop === 'function') growthTop(); // кнопка «Поделиться» (15-growth.js)
}
// готовые сценарии на пустом чате: q — отправить сразу; fill — вставить в поле (дописать детали); file — ещё и выбрать файл;
// cloud — нужен облачный компьютер (включается сам, на Free — предложение тарифа)
const SUGG_BOT = { ic: 'i-tg', t: 'Telegram bot', h: 'Code and launch in the cloud computer', cloud: true, fill: 'Build a Telegram reminder bot in Python (aiogram 3): /add 18:30 Buy milk, /list, /del. Run it in the cloud computer and check that it replies. My token from @BotFather: ' };
const SUGG_CODE = { ic: 'i-code', t: 'Help with code', h: 'Write or explain', q: 'Write a JavaScript function that removes duplicates from an array' };
function suggList() {
  const cloud = typeof CL !== 'undefined' && CL.st?.ok;
  return [
    { ic: 'i-globe', t: 'Landing page', h: 'A website with live preview in a minute', q: 'Make a landing page for the «Zerno» coffee shop: menu with prices, gallery, reviews and a table booking form' },
    { ic: 'i-game', t: 'Game', h: 'In the browser, playable right away', q: 'Make a browser Snake game: arrow keys and swipes, score, high score and increasing speed' },
    cloud ? { ...SUGG_BOT, pro: !clOk() } : SUGG_CODE,
    { ic: 'i-table', t: 'Excel analysis', h: 'Numbers, trends and a chart', file: true, fill: 'Analyze the spreadsheet: key numbers, trends and anomalies — and build a clear chart' },
  ];
}
function renderSugg() {
  const c = cur(), empty = !c || !c.msgs.length;
  $('sugg').innerHTML = empty && MODELS.length ? `<div class="sugg">${suggList().map((x, i) => `<button type="button" data-sg="${i}"><svg><use href="#${x.ic}"/></svg><span><b>${x.t}${x.pro ? ' <em class="sgpro">Pro</em>' : ''}</b><small>${x.h}</small></span></button>`).join('')}</div>` : '';
}
function pickSugg(i) {
  const x = suggList()[i]; if (!x || composerDrafts.protect()) return;
  if (x.q) return send(x.q);
  if (x.cloud) {
    if (!clOk()) return openPlans('Telegram bots and other programs run in the cloud computer — available on the Pro and Max plans.');
    if (AG.on && AG.mode==='cloud' && S.cloudMode!=='off') toast('The model will work in the cloud computer');
  }
  const q = $('q'); q.value = x.fill; grow(); renderSend(); q.focus(); q.setSelectionRange(q.value.length, q.value.length);
  if (x.file) $('fileIn').click();
}
function greet() {
  const h = new Date().getHours(), g = h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  const n = ME.id !== 'guest' ? String(ME.name || '').trim().split(/\s+/)[0] : '';
  return esc(n ? g + ', ' + n : g);
}
function renderChat() {
  const c = cur(), col = $('col');
  const empty = !c || !c.msgs.length;
  document.querySelector('.main').classList.toggle('empty', empty);
  renderSugg();
  if (empty) {
    const p = S.projects.find((x) => x.id === S.proj);
    const sub = !MODELS.length ? 'Models are not connected yet' : (p ? 'New chat in this project' : 'What shall we work on today?');
    col.innerHTML = `<div class="hello"><h1>${p ? esc(p.name) : greet()}</h1><p class="hi-sub">${sub}</p>${p ? `<div class="pinfo">${p.instructions ? 'Instructions: ' + esc(p.instructions.length > 140 ? p.instructions.slice(0, 140) + '…' : p.instructions) + ' ' : 'This project has no instructions yet. '}${p.files?.length ? '· Files: ' + p.files.length + ' ' : ''}<button data-pset="${p.id}">${p.instructions || p.files?.length ? 'Edit' : 'Add'}</button></div>` : ''}</div>`;
    window.PremierNebula?.sync(col);
  window.AgentTimeline?.sync(col);
    return;
  }
  col.innerHTML = c.msgs.map((m, i) => {
    const cls = seen.has(m.id) ? '' : ' in'; seen.add(m.id);
    if (m.r === 'u') return `<div class="msg u-wrap${cls}" data-id="${m.id}">${uAtts(m)}${m.pick ? `<div class="u"><div class="upick"><svg><use href="#i-pick"/></svg>${esc(m.pick.name)}${m.pick.text ? ' — «' + esc(m.pick.text.slice(0, 40)) + '»' : ''}</div></div>` : ''}${m.t ? `<div class="u"><div class="bub">${esc(m.t)}</div></div>` : ''}<div class="acts u"><button class="ib" data-edit="${i}" aria-label="Edit" data-core-tip="Edit"><svg><use href="#i-edit"/></svg></button><button class="ib" data-copy="${i}" aria-label="Copy" data-core-tip="Copy"><svg><use href="#i-copy"/></svg></button></div></div>`;
    const line=window.AgentTimeline?.layout(m,i);
    const unified=!line && typeof TaskCard!=='undefined' && TaskCard.active?.(m);
    const activity=line ? thinkHtml(m) : unified ? TaskCard.work(m,i) : `${logHtml(m)}${fsHtml(m)}${agHtml(m)}${runsHtml(m)}`;
    const issue = requestIssue(m);
    const text = line ? line.tail : md(stripLog(m.live && SHOWN.has(m) ? m.t.slice(0, SHOWN.get(m)) : m.t), m.id, m.sources);
    const body = text + (m.err ? `<div class="errbox">${esc(issue)}</div>${requestActions(m, i, i === c.msgs.length - 1)}` : m.live && !m.thinking ? '<span class="cursor"></span>' : '');
    return `<div class="msg a${cls}" data-id="${m.id}"><div class="who"><div class="mark${m.thinking ? ' breathe' : ''}"></div>${PremierLogos.answer(m,MODELS)}Premier <i>· ${esc(m.m || '')}${m.thinking ? ' · thinking…' : ''}</i></div>${activity}${m.validation && m.validation.status !== 'passed' ? validationHtml(m) : ''}${line?.html||''}<div class="md${line?' atl-tail':''}">${body}</div>${window.AgentControl?.notes(m)||''}${window.AgentPlanner?.render(m,i)||''}${line?.foot||''}${unified?'':outsHtml(m)}${moreHtml(m)}${window.verifyHtml ? verifyHtml(m) : ''}${m.validation?.status === 'passed' ? validationHtml(m) : ''}${m.live ? '' : srcHtml(m)}${typeof brChip === 'function' ? brChip(m) : ''}${m.live ? '' : `<div class="cv-footer"><div class="acts">${m.t ? `<button class="ib" data-copy="${i}" aria-label="Copy" data-core-tip="Copy"><svg><use href="#i-copy"/></svg></button>` : ''}${m.err || m.pendingGen ? '' : `<button class="ib" data-redo="${i}" aria-label="Regenerate" data-core-tip="Regenerate"><svg><use href="#i-redo"/></svg></button>`}${(TTS || VOICES.length) && !m.err && m.t ? `<button class="ib${SPEAK === m.id ? ' on' + (SPEAK_LOAD ? ' load' : '') : ''}" data-speak="${m.id}" aria-label="${SPEAK === m.id ? 'Stop' : 'Read aloud'}" data-core-tip="${SPEAK === m.id ? 'Stop' : 'Read aloud'}"><svg><use href="#i-speak"/></svg></button>` : ''}${metaHtml(m)}</div>${requestDetailsHtml(m, issue)}</div>`}${unified||typeof TaskCard==='undefined'?'':TaskCard.slot(m,i)}</div>`;
  }).join('');
  if(typeof TaskCard!=='undefined')TaskCard.mount(c,col);
  window.PremierNebula?.sync(col);
  window.AgentTimeline?.sync(col);
}
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
// the steps of an answer as data: icon, label, running or not, failed or not — the work log is built from them
function stepRows(m) {
  return (m.steps || []).map((st, i) => {
    const on = m.live && m.stepOn && i === m.steps.length - 1;
    const [ic, label] = st.s === 'search' ? ['i-search', (on ? 'Searching: ' : 'Searched: ') + '«' + st.q + '»'] : st.s === 'read' ? ['i-book', (on ? 'Reading: ' : 'Read: ') + host(st.q)]
      : st.s === 'view' ? ['i-globe', (on ? 'Viewing: ' : 'Viewed: ') + host(st.q)]
      : st.s === 'bopen' ? ['i-globe', (on ? 'Opening in the browser: ' : 'Opened in the browser: ') + host(st.q)]
      : st.s === 'bclick' ? ['i-pick', (on ? 'Clicking: ' : 'Clicked: ') + '“' + st.q + '”']
      : st.s === 'btype' ? ['i-edit', (on ? 'Typing: ' : 'Typed: ') + '“' + st.q + '”']
      : st.s === 'bscroll' ? ['i-down', on ? 'Scrolling the page…' : 'Scrolled the page']
      : st.s === 'bai' ? ['i-globe', typeof baName==='function'?baName(st.q):'Premier Browser']
      : st.s === 'bback' ? ['i-globe', on ? 'Going back to the previous page…' : 'Went back to the previous page']
      : st.s === 'bwait' ? ['i-user', on ? 'Waiting: you are controlling the browser' : 'Waited while you controlled the browser']
      : st.s === 'bask' ? ['i-lock', (on ? 'Waiting for your permission: ' : 'Asked permission: ') + '“' + st.q + '”']
      : st.s === 'check' ? ['i-globe', on ? 'Checking the website in a browser…' : st.ok ? 'Checked the website in a browser — all good' : 'Checked the website in a browser']
      : st.s === 'fix' ? ['i-warn', on ? 'Found issues — fixing…' : 'Found and fixed issues']
      : st.s === 'waiting' ? ['i-brain', waitLabel(st, on)]
      : st.s === 'limit' ? ['i-warn', 'This answer ran out of steps (' + st.q + ') — the model is summing up']
      : st.s === 'repair' ? ['i-code', on ? 'Requesting complete HTML instead of a promise…' : 'Requested complete HTML again']
      : st.s === 'repair_edit' ? ['i-code', 'Rechecking targeted edits']
      : st.s === 'edit' ? ['i-code', 'Current-version editing mode: ' + st.q]
      : st.s === 'create' ? ['i-code', 'New-version creation mode']
      : st.s === 'mem' ? ['i-brain', 'Remembered: ' + st.q] : st.s === 'forget' ? ['i-brain', 'Forgot: ' + st.q]
      : st.s === 'code' ? ['i-code', on ? 'Running code…' : 'Ran code']
      : st.s === 'image' ? ['i-image', (on ? 'Drawing: ' : 'Generated image: ') + '«' + st.q + '»']
      : st.s === 'asset' ? ['i-file', (on ? 'Downloading 3D model: ' : 'Downloaded 3D model: ') + st.q]
      : st.s === 'video' ? ['i-video', (on ? 'Generating video: ' : 'Generated video: ') + '«' + st.q + '»'] : ['i-warn', 'Failed: ' + st.q];
    const live = on && st.s === 'waiting' && st.from ? ` data-wfrom="${st.from}" data-wq="${esc(st.q || '')}"` : '';
    return { ic, label, on, live, bad: !on && ic === 'i-warn' && st.s !== 'fix' && st.s !== 'limit' };
  });
}
const stepHtml = (r) => `<div class="step${r.on ? ' on' : ''}${r.bad ? ' bad' : ''}"><svg><use href="#${r.ic}"/></svg><span${r.live}>${esc(r.label)}</span></div>`;
// Work log: one line in the machine voice — what the machine did and how long it took; a click opens it
// into the steps and the reasoning. While the machine works, a Core particle breathes on the line and the time runs.
const LOG_AT = new WeakMap(), LOG_OPEN = new Map(); // working time: the message keeps only the total (logMs), the start of the current span lives here
document.addEventListener('click', (e) => { const s = e.target.closest?.('.wl > summary'); if (s) setTimeout(() => LOG_OPEN.set(s.parentElement.dataset.log, s.parentElement.open)); });
function logMs(m, on) {
  const from = LOG_AT.get(m);
  if (on && !from) LOG_AT.set(m, m.logMs || m.t || !m.sentAt ? Date.now() : m.sentAt);
  else if (!on && from) { m.logMs = (m.logMs || 0) + Math.max(0, Date.now() - from); LOG_AT.delete(m); }
  return m.logMs || (m.live ? 0 : (m.thinkMs || 0) + (m.steps || []).reduce((n, st) => n + (st.s === 'waiting' ? (st.end && st.from ? st.end - st.from : st.ms || 0) : 0), 0));
}
function logHtml(m) {
  const rows = stepRows(m);
  if (!rows.length && !m.think) { delete m.logMs; LOG_AT.delete(m); return ''; }
  const on = !!m.live && (!!m.stepOn || !m.t), thinking = on && !!m.think && !m.t && !m.stepOn;
  const ms = logMs(m, on), from = LOG_AT.get(m), last = rows.at(-1), now = on && last?.on ? last : null;
  const ics = [...(m.think ? ['i-brain'] : []), ...rows.map((r) => r.ic)].filter((x, i, a) => x !== a[i - 1]);
  const strip = ics.slice(0, 6).map((ic) => `<svg><use href="#${ic}"/></svg>`).join('') + (ics.length > 6 ? `<i>+${ics.length - 6}</i>` : '');
  const text = now ? `<span class="wl-t"${now.live}>${esc(now.label)}</span>` : `<span class="wl-t">${thinking || !last ? thinkLabel(m, thinking) : esc(last.label)}</span>`;
  const time = from ? `<span class="wl-ms" data-wl-from="${from}" data-wl-ms="${m.logMs || 0}">${waitFmt((m.logMs || 0) + Date.now() - from)}</span>` : ms ? `<span class="wl-ms">${waitFmt(ms)}</span>` : '';
  const open = LOG_OPEN.has(m.id) ? LOG_OPEN.get(m.id) : thinking;
  return `<details class="wl${on ? ' on' : ''}${rows.some((r) => r.bad) ? ' bad' : ''}" data-log="${m.id}"${open ? ' open' : ''}><summary><span class="wl-st" aria-hidden="true"></span><span class="wl-ic" aria-hidden="true">${strip}</span>${text}${time}</summary><div class="wl-b">${thinkHtml(m)}${rows.length ? `<div class="steps">${rows.map(stepHtml).join('')}</div>` : ''}</div></details>`;
}
setInterval(() => { for (const el of document.querySelectorAll('[data-wl-from]')) el.textContent = waitFmt(+el.dataset.wlMs + Date.now() - +el.dataset.wlFrom); }, 1000);
// "The model is thinking · 1m 05s": one live line instead of a new "waiting" line every 30 seconds; ticks every second.
const waitFmt = (ms) => { const t = Math.max(0, Math.round(ms / 1000)); return t < 60 ? t + 's' : Math.floor(t / 60) + 'm ' + String(t % 60).padStart(2, '0') + 's'; };
function waitLabel(st, on) {
  if (st.ms == null) return st.q;
  return on && st.from ? (st.q || 'The model is thinking') + ' · ' + waitFmt(Date.now() - st.from) : 'The model thought for ' + waitFmt(st.end && st.from ? st.end - st.from : st.ms);
}
setInterval(() => { for (const el of document.querySelectorAll('[data-wfrom]')) el.textContent = el.dataset.wq + ' · ' + waitFmt(Date.now() - +el.dataset.wfrom); }, 1000);
const OPEN = new Set();
document.addEventListener('toggle', (e) => { const k = e.target.dataset?.key; if (k) e.target.open ? OPEN.add(k) : OPEN.delete(k); }, true);

const requestLabel = (ru, en) => RICH_EN ? en : ru;
// Ошибка может содержать ответ внешнего сервиса. Показываем только свои формулировки.
function requestIssue(m) {
  const t = requestLabel, outcome = m.diag?.outcome, error = typeof m.err === 'string' ? m.err : '';
  if (m.pendingGen && !m.live) return t('Когда связь восстановится, проверим, готов ли ответ.', 'We’ll check for the reply when the connection returns.');
  if (outcome === 'site_limit') return t('Лимит сайтов на сегодня исчерпан.', 'You’ve reached today’s site limit.');
  if (outcome === 'media_error') return t('Не удалось создать изображение. Попробуйте ещё раз.', 'The image couldn’t be generated. Try again.');
  if (outcome === 'edit_rejected') return t('Правки не применены. Уточните, что нужно изменить.', 'The edits weren’t applied. Clarify what needs to change.');
  if (outcome === 'repair_error' || outcome === 'missing_artifact') return t('Не удалось собрать результат. Попробуйте разбить задачу на части.', 'The result couldn’t be built. Try splitting the task into steps.');
  if (outcome === 'timeout' || /^(Ответ готовился слишком долго|The answer took too long)/i.test(error)) return t('Время ожидания истекло. Повторите запрос или разбейте задачу на части.', 'The request timed out. Retry or split the task into steps.');
  if (!m.err && outcome !== 'upstream_error' && outcome !== 'error') return '';
  if (/^(Соединение оборвалось|Нет связи|Не удалось подключиться|Connection dropped|No connection|Could not connect|Failed to fetch)/i.test(error)) return t('Связь прервалась. Проверьте подключение и повторите запрос.', 'Connection lost. Check your connection and retry.');
  if (/^(Ответ не сохранился|The answer was not kept)/i.test(error)) return t('Ответ больше недоступен. Повторите запрос.', 'The reply is no longer available. Retry the request.');
  if (/^(Цена запроса изменилась|(?:The )?(?:request )?price changed)/i.test(error))
    return t('Цена запроса изменилась. Проверьте новую цену и повторите отправку. Сообщения не списаны.', 'The request price changed. Check the new price and send again. No messages were charged.');
  if (/^(Для этого запроса не хватает лимита|Не хватает лимита на этот запрос|Not enough allowance for this request|Суточного лимита|Недельного лимита|Not enough of (today’s|your weekly) allowance)/i.test(error))
    return WeeklyUI.blocked(BILL?.quota?.ends, /сброс или|reset or/i.test(error));
  if (/^(Дневной лимит|Достигнут дневной предел|Daily limit|The daily limit)/i.test(error)) return t('Дневной лимит исчерпан. Он обновится в полночь по Москве.', 'Daily limit reached. It resets at midnight Moscow time.');
  if (/^(Оставшегося лимита|Not enough of your limit)/i.test(error)) return t('Не хватает лимита для этой модели. Выберите модель полегче или дождитесь обновления лимита.', 'Not enough quota for this model. Try a lighter model or wait for your limit to reset.');
  if (/^(Подписка заморожена|Subscription frozen)/i.test(error)) return t('Подписка заморожена. Обратитесь в поддержку Premier.', 'Your subscription is frozen. Contact Premier support.');
  if (/^(Модель не выбрана|No model selected)/i.test(error)) return t('Выберите модель и повторите запрос.', 'Select a model and retry.');
  if (/^(Модель «|Model «|Ultra-модели|Ultra models)/i.test(error)) return t('Выберите модель, доступную на вашем тарифе.', 'Select a model that’s available on your plan.');
  if (/^(Запрос слишком|The request is too)/i.test(error)) return t('Запрос слишком большой. Уберите часть вложений или начните новый чат.', 'The request is too large. Remove some attachments or start a new chat.');
  if (/^(Слишком много сообщений|Уже идут|Модель перегружена|Too many messages)/i.test(error)) return t('Слишком много запросов. Подождите немного и повторите.', 'Too many requests. Wait a little and retry.');
  if (/^(Модель вернула пустой|The model returned an empty)/i.test(error)) return t('Модель вернула пустой ответ. Попробуйте ещё раз.', 'The model returned an empty reply. Try again.');
  if (outcome === 'upstream_error' || /^(Модель|Model )/i.test(error)) return t('Модель не завершила ответ. Выберите другую модель или попробуйте позже.', 'The model couldn’t finish the reply. Try another model or retry later.');
  return t('Не удалось получить ответ. Попробуйте ещё раз.', 'Couldn’t get a reply. Try again.');
}
function requestActions(m, index, last) {
  if (m.live) return '';
  const t = requestLabel;
  if (m.pendingGen) return `<div class="cu-acts"><button type="button" data-cuerr="resume">${t('Проверить ответ', 'Check for reply')}</button></div>`;
  if (!last) return '';
  const partial = !m.taskId && m.t && (!m.diag?.outcome || ['error', 'timeout', 'upstream_error'].includes(m.diag.outcome));
  return `<div class="cu-acts">
    ${partial ? `<button type="button" data-more="1">${t('Продолжить ответ', 'Continue response')}</button>` : ''}
    <button type="button" data-redo="${index}">${t('Повторить', 'Retry')}</button>
    <button type="button" data-cuerr="model">${t('Другая модель', 'Another model')}</button>
    <button type="button" data-cuerr="status">${t('Статус моделей', 'Model status')}</button>
  </div>`;
}
function requestDetailsHtml(m, issue) {
  const t = requestLabel, d = m.diag || {}, key = m.id + ':request';
  const status = m.cancelled || d.outcome === 'cancelled' ? t('Остановлен', 'Stopped')
    : d.outcome === 'budget_limit' ? t('Остановлено по лимиту', 'Stopped at spending limit')
    : m.pendingGen ? t('Ожидаем соединения', 'Waiting to reconnect')
    : issue && (m.t && (!d.outcome || ['error', 'timeout', 'upstream_error'].includes(d.outcome)) || /^(Соединение оборвалось|Connection dropped)/i.test(m.err)) ? t('Прерван', 'Interrupted')
    : issue ? t('Не выполнен', 'Failed')
    : d.outcome === 'needs_clarification' ? t('Нужно уточнение', 'Needs clarification')
    : m.validation?.status === 'failed' ? t('Проверка не пройдена', 'Result check failed')
    : m.more ? t('Можно продолжить', 'Can continue') : t('Выполнен', 'Completed');
  const rows = [[t('Статус', 'Status'), status]];
  if (issue) rows.push([t('Что произошло', 'What happened'), issue]);
  if (m.m) rows.push([t('Модель', 'Model'), m.m]);
  if (m.effort) rows.push([t('Глубина рассуждений','Reasoning effort'), m.effortFallback ? t('Провайдер отклонил: ', 'Provider rejected: ') + m.effort : m.effort]);
  if (Number.isFinite(d.firstTextMs) && d.firstTextMs >= 0) {
    const first = d.firstTextMs;
    rows.push([t('До начала ответа', 'Time to first text'), first < 1000 ? first + t(' мс', ' ms') : richDur(first)]);
  }
  const ms = Number.isFinite(m.dur) && m.dur > 0 ? m.dur : d.ms;
  if (Number.isFinite(ms) && ms > 0) rows.push([t('Длительность', 'Duration'), richDur(ms)]);
  if (Number.isSafeInteger(d.tools) && d.tools > 0) rows.push([t('Вызовы инструментов', 'Tool calls'), d.tools]);
  if (Array.isArray(d.quotaParts)) {
    const parts=d.quotaParts.filter(v=>Number.isFinite(v)&&v>=0).map(v=>v+'%');
    if (d.quotaPending) parts.push(t('Ожидает сверки','Pending review'));
    rows.push([t('Расход лимита','Quota used'),parts.join(' + ')||'0%']);
  } else if (Number.isFinite(d.charged) && d.charged >= 0) rows.push([t('Учтено в лимите', 'Counted toward quota'), d.charged ? t('Да', 'Yes') : t('Нет', 'No')]);
  if (typeof d.id === 'string' && /^[a-f0-9]{12}$/.test(d.id)) rows.push([t('ID запроса', 'Request ID'), d.id]);
  return `<details class="cv-request" data-key="${esc(key)}"${OPEN.has(key) ? ' open' : ''}>
    <summary>${t('Детали запроса', 'Request details')}</summary>
    <dl>
      ${rows.map(([label, value]) => `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>`).join('')}
    </dl>
  </details>`;
}

const thinkLabel = (m, on) => on ? 'Thinking…' : 'Reasoning' + (m.thinkMs ? ' · ' + Math.max(1, Math.round(m.thinkMs / 1000)) + ' s' : '');
function thinkHtml(m) {
  if (!m.think) return '';
  const on = m.live && !m.t, k = m.id + ':think';
  return `<details class="think${on ? ' on' : ''}" data-key="${k}"${on || OPEN.has(k) ? ' open' : ''}><summary><svg><use href="#i-brain"/></svg><span>${thinkLabel(m, on)}</span></summary><div class="think-b">${esc(m.think.trim())}</div></details>`;
}
function runsHtml(m) {
  if (!m.runs?.length) return '';
  return `<div class="runs">${m.runs.map((r, i) => {
    const k = m.id + ':r' + i, ok = r.exit === 0 && !r.timeout;
    return `<details class="run" data-key="${k}"${OPEN.has(k) ? ' open' : ''}><summary><svg><use href="#i-code"/></svg><b>Python</b><span class="${ok ? '' : 'bad'}">${r.timeout ? 'timed out' : ok ? 'completed' : 'error'} · ${(r.ms / 1000).toFixed(1)} s</span></summary><div class="pre"><div class="bar"><span>python</span><button data-copycode>Copy</button></div><pre>${codeTag(r.code, 'python')}</pre>${r.out ? `<div class="outp">${esc(r.out)}</div>` : ''}${r.err ? `<div class="outp err">${esc(r.err)}</div>` : ''}</div></details>`;
  }).join('')}</div>`;
}
// строки-журналы, которые раньше дописывались в ответы; модели иногда пишут их сами, ничего не сделав — не показываем и не отправляем
const LOG_RE = /^[ \t]*\[(Действия на компьютере|Изменения в папке|Нарисованные картинки|Сделанные видео|Созданные файлы):[^\n]*\][ \t]*$/gm;
const stripLog = (t) => String(t || '').replace(LOG_RE, '').replace(/\n{3,}/g, '\n\n').trim();
// история для модели. Что реально выполнено инструментами, сообщаем заметкой в начале СЛЕДУЮЩЕГО сообщения пользователя,
// а не в тексте ответа ассистента — иначе модель копирует формат и «выполняет» действия на словах
function buildHistory(list) {
  const out = []; let log = [];
  for (const x of list) {
    if (x.r === 'u') {
      let c = apiContent(x);
      if (log.length) {
        const note = '(Premier log — actions actually performed by tools in the previous assistant response: ' + log.join('; ') + '. The assistant does not write these notes.)\n\n';
        c = typeof c === 'string' ? note + c : [{ type: 'text', text: note + (c.find((p) => p.type === 'text')?.text || '') }, ...c.filter((p) => p.type !== 'text')];
        log = [];
      }
      out.push({ role: 'user', content: c });
    } else {
      const clarifications=Array.isArray(x.steer?.notes)?x.steer.notes.filter(n=>n.state==='sent').map(n=>n.text).join('\n'):'';
      if(clarifications){const prev=out.at(-1);if(prev?.role==='user'&&typeof prev.content==='string')prev.content+='\n\n'+clarifications;else out.push({role:'user',content:clarifications});}
      out.push({ role: 'assistant', content: x.validation && x.validation.status !== 'passed' ? '(The code in this attempt was not verified by Premier and does not automatically become the active base. Result: ' + x.validation.status + '; ' + (x.validation.checks || []).filter(c => !['passed','not_required'].includes(c.status)).map(c => c.label + ': ' + c.detail).join('; ') + ')' : stripLog(x.t) || '(response contains no text)', gens: x.gens?.length ? x.gens.map((g) => ({ url: g.url, prompt: String(g.prompt || '').slice(0, 200) })).slice(0, 4) : undefined, ...(x.validation ? { validation: { status: x.validation.status } } : {}) });
      log = [
        ...(x.runs?.some((r) => r.files?.length) ? ['files created ' + x.runs.flatMap((r) => (r.files || []).map((f) => f.name)).join(', ')] : []),
        ...(x.assets?.length ? ['downloaded actual 3D models: ' + x.assets.map(a => a.ref + ' (' + a.name + '; license: ' + a.license + ')').join(', ')] : []),
        ...(x.gens?.length ? ['generated images: ' + x.gens.map((g) => '«' + (g.prompt || '').slice(0, 200) + '»').join(', ')] : []),
        ...(x.vids?.length ? ['generated videos: ' + x.vids.map((g) => '«' + (g.prompt || '').slice(0, 200) + '»').join(', ')] : []),
        fsSummary(x), agSummary(x)].filter(Boolean);
      if ((x.agops?.length || x.fsops?.length) && !log.some((l) => /^(on computer|in folder): /.test(l))) log.push('no computer or folder actions were performed');
      else if (!x.agops?.length && !x.fsops?.length && /(удал|созда|переимен|перемест|запуст|выполн|\b(delet|creat|renam|mov|launch|execut|install)(e|ed|ing)\b|\bran\b)\S*/i.test(x.t || '') && (typeof AG !== 'undefined' && (AG.conn || clUsable()))) log.push('computer tools were NOT called in this response, so nothing on the computer changed');
    }
  }
  return out;
}
function gensHtml(m) {
  const kind = m.live && m.stepOn ? m.steps?.at(-1)?.s : '', wait = kind === 'image' || kind === 'video';
  const n = (m.gens?.length || 0) + (m.vids?.length || 0) + (wait ? 1 : 0);
  if (!n) return '';
  const dl = '<svg><use href="#i-dl"/></svg>';
  return `<div class="gens${n > 1 ? ' multi' : ''}">${(m.gens || []).map((g, i) => `<figure class="gen"><img src="${esc(g.url)}" alt="${esc(g.prompt || 'Image')}" data-core-tip="${esc(g.prompt || '')}" data-zoom loading="lazy"><a class="gen-dl" href="${esc(g.url)}?dl=1" download="premier-${i + 1}.${esc(g.name.split('.').pop())}" aria-label="Download" data-core-tip="Download">${dl}</a></figure>`).join('')}${(m.vids || []).map((v, i) => `<figure class="gen vid"><video src="${esc(v.url)}" controls playsinline loop preload="metadata" aria-label="${esc(v.prompt || '')}" data-core-tip="${esc(v.prompt || '')}"></video><a class="gen-dl" href="${esc(v.url)}?dl=1" download="premier-video-${i + 1}.${esc(v.name.split('.').pop())}" aria-label="Download" data-core-tip="Download">${dl}</a></figure>`).join('')}${wait ? drawHtml(m, kind) : ''}</div>`;
}
// «модель рисует»: живая анимация, пока картинка/видео готовится
function drawHtml(m, kind) {
  const v = kind === 'video', p = v && Number.isFinite(m.vprog) ? m.vprog : null;
  m.drawAt ||= Date.now(); const sec = Math.round((Date.now() - m.drawAt) / 1000), t = sec >= 60 ? Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0') : sec + ' s';
  const field = v ? '<div class="core-gather" aria-hidden="true"><span class="core-gather__block"></span></div>'
    : '<canvas class="neb-sky" width="480" height="480" aria-hidden="true"></canvas><svg class="neb-mark" viewBox="0 0 32 32" aria-hidden="true"><path d="M16 1Q18 14 31 16Q18 18 16 31Q14 18 1 16Q14 14 16 1Z"/></svg>';
  return `<figure class="gen draw${v ? ' v' : ' nebula'}">${field}
    <figcaption><b>${v ? 'Generating video' : 'Generating image'}</b><span data-dtime>${p != null ? p + '% · ' : ''}${t}</span>${v ? `<em class="dbar"><i style="width:${p ?? 3}%"></i></em><small>Video generation takes 1–5 minutes. You can leave the page — the video will be here when you come back</small>` : ''}</figcaption></figure>`;
}
setInterval(() => { // тикаем таймер в карточке рисования без полной перерисовки чата
  const LDM = liveMap.get(S.cur); if (!LDM?.drawAt) return; const el = document.querySelector('.gen.draw [data-dtime]'); if (!el) return;
  const sec = Math.round((Date.now() - LDM.drawAt) / 1000), t = sec >= 60 ? Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0') : sec + ' s';
  el.textContent = (Number.isFinite(LDM.vprog) ? LDM.vprog + '% · ' : '') + t;
}, 1000);
function assetHtml(m) {
  const hasCode = !!PremierArtifact.latest(m.t || ''), used = PremierAssets.ids(m.t || '').length;
  if (!m.assets?.length && !used) return '';
  return '<div class="outs">' + (m.assets || []).map(a => `<a class="ofile" href="/a/${esc(a.id)}/model.glb" download="model.glb"><b>${esc(a.name)}</b><small>${fmtB(a.size)} · GLB · ${esc(a.license)} (not automatically verified)</small></a>`).join('') +
    (hasCode ? `<button class="btn" data-zip="${esc(m.id)}" data-fmt="zip">Download project with 3D models (ZIP)</button>` : '') + '</div>';
}
// The tool steps of the answer ran out (the server sent more) — one button continues. Only under the last answer of the chat.
function moreHtml(m) {
  const c = cur(); if (m.taskId || !m.more || m.live || m.err || !c || c.msgs.at(-1) !== m) return '';
  return '<div class="outs cfs"><button type="button" class="btn" data-more="1">Continue</button><small class="cfs-more">This answer ran out of steps. The model continues from where it stopped; the continuation is a new message.</small></div>';
}
// срок хранения результатов Python (CLD-18): сервер присылает его вместе с файлами
function keepHtml(m) {
  const k = (m.runs || []).map((r) => r.files?.length && r.keep).filter(Boolean).pop(); if (!k || !(k.days > 0 || k.purged)) return '';
  const t = k.days > 0 ? `Files are kept for ${k.days} days — download the ones you need.` + (k.purged ? ` The oldest results (${k.purged}) were removed to free up space.` : '') : `The oldest results (${k.purged}) were removed to free up space.`;
  return `<div class="outs-keep">${esc(t)}</div>`;
}
function outsHtml(m) {
  const cf = typeof cloudFilesHtml === 'function' ? cloudFilesHtml(m) : ''; // файлы облачного компьютера — карточками под ответом
  const list = (m.runs || []).flatMap((r) => r.files || []); if (!list.length) return cf + gensHtml(m) + assetHtml(m);
  return `<div class="outs">${list.map((f) => f.image
    ? `<div class="imgw"><img src="${esc(f.url)}" alt="${esc(f.name)}" data-zoom loading="lazy"><a href="${esc(f.url)}?dl=1" download="${esc(f.name)}">${esc(f.name)} · download</a></div>`
    : `<a class="ofile" href="${esc(f.url)}?dl=1" download="${esc(f.name)}"><span class="art-ic"><svg><use href="#i-file"/></svg></span><span style="min-width:0"><b>${esc(f.name)}</b><small>${fmtB(f.size)} · download</small></span></a>`).join('')}</div>` + keepHtml(m) + cf + gensHtml(m) + assetHtml(m);
}
function srcHtml(m) {
  if (!m.sources?.length) return '';
  // if the text has footnotes, show only the sources it cites
  const all = m.sources.map((x, i) => ({ ...x, n: x.n || i + 1 })), cited = citedNums(m.t), used = all.filter((x) => cited.has(x.n));
  return `<div class="srcs">${(used.length ? used : all.slice(0, 12)).map((x) => `<a class="src" href="${esc(x.url)}" target="_blank" rel="noopener" data-core-tip="${esc(citeTip(x))}"><b>${x.n}</b><span>${esc(host(x.url))}</span></a>`).join('')}</div>`;
}
function renderSend() {
  window.AgentControl?.paint();
  if(typeof toolModes !== 'undefined') toolModes.webButton(); else { $('webBtn').hidden = !CFG.search; $('webBtn').classList.toggle('on', !!S.web); $('webBtn').setAttribute('aria-pressed', String(!!S.web)); }
  $('imgBtn').hidden = !CFG.image; $('imgBtn').classList.toggle('on', !!S.img); $('imgBtn').setAttribute('aria-pressed', String(!!S.img));
  const st = busyMap.has(S.cur); const b = $('send'); b.classList.toggle('stop', st);
  b.disabled = !st && ((!$('q').value.trim() && !PEND.length) || !MODELS.length);
  b.setAttribute('aria-label', st ? 'Stop' : 'Send');
}
function render() { renderSide(); renderTop(); renderChat(); renderSend(); }
const toBottom = (force = false) => chatFollow.bottom(force);

function validationHtml(m) {
  if (!m.validation) return '';
  const v=m.validation, title=v.status==='passed'?'Technical check passed':v.status==='failed'?'Check failed':'Functionality has not been verified';
  const labels={passed:'✓',failed:'✕',unverified:'?',not_required:'—'};
  return `<details class="validation-box" data-vs="${esc(v.status)}" ${v.status==='passed'?'':'open'}><summary>${esc(title)}</summary><ul>${(v.checks||[]).map(c=>`<li>${esc(labels[c.status]||'?')} ${esc(c.label)}<small>${esc(c.detail)}</small></li>`).join('')}</ul><small>This is a technical smoke test, not a full gameplay review. An unverified version will not automatically replace the active version.</small></details>`;
}
