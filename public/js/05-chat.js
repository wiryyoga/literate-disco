// Premier — клиент: chat (общие переменные — в 01-core.js; файлы подключаются по порядку в chat.html)
/* ---------- models ---------- */
async function loadModels() {
  try { MODELS = await (await fetch('/api/models')).json(); } catch { MODELS = []; }
  try { CFG = await (await fetch('/api/config')).json(); } catch { CFG = { search: false }; }
  pickModel();
  save(); render();
}

/* ---------- chat ---------- */
// Сколько символов ответа уже показано: текст выводится плавно, а не рывками по кускам от сервера.
const SHOWN = new WeakMap();
// Ответ готовится на сервере, даже когда человек ушёл: закрыл вкладку, свернул приложение, пропала связь.
// Готовый ответ ждёт на сервере сутки (CHAT_GEN_KEEP_HOURS) и переживает перезапуск. При возвращении страница
// сама дочитывает его через /api/chat/resume — сидеть и ждать с открытым окном не нужно.
const PENDING_TTL = 24 * 3600e3, PENDING_MAX = 30 * 24 * 3600e3;
const GEN_GONE = 'Ответ не сохранился на сервере: прошло слишком много времени или сервер перезапускался. Нажмите «Повторить».';
const GEN_CUT = 'Соединение оборвалось — ответ не дошёл до конца. Нажмите «Повторить», чтобы сгенерировать его заново.';
const GEN_LOST = 'Нет связи с сервером. Ответ готовится дальше и подгрузится сам, когда связь вернётся.';
// id живого сообщения -> { at: когда последний раз пришли данные (сервер шлёт «#kb» каждые 15 с), cut: оборвать соединение и переподключиться }
const NET = new Map();
// ответ, которого в этом браузере ещё нет: страницу закрыли раньше, чем он пришёл (или чат открыт на другом устройстве)
const emptyAnswer = (m) => !m.t && !m.gens?.length && !m.vids?.length && !m.runs?.length && !m.assets?.length && !m.agops?.length && !m.fsops?.length && !m.cfiles?.files?.length && !m.cfiles?.dirs?.length && !m.steps?.length;
function pendingOf(c) {
  if (busyMap.has(c.id)) return null;
  let best = null;
  for (const m of c.msgs) {
    if (m.r !== 'a' || m.cancelled || m.live || m.runtime) continue;
    let at = 0;
    if (m.pendingGen) { // ответ готовился, когда страницу закрыли или пропала связь
      if (Date.now() - m.pendingGen < PENDING_MAX) at = m.pendingGen;
      else { delete m.pendingGen; if (!m.err || m.err === GEN_LOST) m.err = emptyAnswer(m) ? GEN_GONE : GEN_CUT; }
    } else if (!m.err && m === c.msgs.at(-1) && emptyAnswer(m) && m.sentAt && Date.now() - m.sentAt < PENDING_TTL) at = m.sentAt;
    if (at && (!best || at > best.at)) best = { c, m, at };
  }
  return best;
}
function findPending() { return S.chats.map(pendingOf).filter(Boolean).sort((a, b) => b.at - a.at); }
function startPendingResume() {
  const list = findPending(); if (!list.length) return;
  // чат с ответом, которого человек ждал только что, открываем; остальные ответы дочитываются в фоне
  const f = list[0];
  if (!window.premierReturningToChat && !anyBusy() && !S.cur && Date.now() - f.at < 30 * 60000) { S.cur = f.c.id; persistLocal(); }
  render();
  for (const x of list) stream(x.c, x.m, true);
}
async function readLines(body, id, onLine, ndjson = true) {
  const rd = body.getReader(), dec = new TextDecoder(); let buf = '';
  try {
    for (;;) {
      const { done, value } = await rd.read();
      const n = NET.get(id); if (n) n.at = Date.now();
      const chunk = dec.decode(value, { stream: !done });
      if (!ndjson) { if (chunk) onLine({ t: chunk }); if (done) return; continue; }
      const lines = (buf + chunk).split('\n'); buf = done ? '' : lines.pop();
      for (const line of lines) {
        if (!line.trim() || line.trim() === '#kb') continue;
        // Повреждённую строку нельзя пропускать: сместится from и потеряется часть ответа.
        let event;
        try { event = JSON.parse(line); } catch { throw new Error(GEN_CUT); }
        if (!event || typeof event !== 'object' || Array.isArray(event)) throw new Error(GEN_CUT);
        onLine(event);
        if (event.fin) return;
      }
      if (done) return;
    }
  } finally { rd.cancel().catch(() => {}); }
}
// Дочитываем ответ с сервера: с места pos() и до отметки конца (isFin). Связь может рваться много раз — каждый раз
// продолжаем с того же места. Итог: 'done' — получен целиком; 'gone' — на сервере такого ответа нет;
// 'lost' — связь так и не вернулась (ответ остаётся ждать на сервере); 'stop' — остановил человек.
async function tryResume(msg, pos, handle, ra, isFin) {
  let fails = 0;
  while (msg.live && !ra.signal.aborted) {
    if (navigator.onLine === false) return 'lost';
    const at = new AbortController(), off = () => at.abort(), was = pos();
    ra.signal.addEventListener('abort', off);
    NET.set(msg.id, { at: Date.now(), cut: off });
    try {
      const rr = await fetch('/api/chat/resume?g=' + encodeURIComponent(msg.id) + '&from=' + was + (msg.taskId?'&taskId='+encodeURIComponent(msg.taskId):''), { signal: at.signal });
      if (rr.status === 401) { toLogin(); return 'lost'; }
      // Вопрос уже виден на втором устройстве, а POST ещё может загружаться.
      if (rr.status === 404 && (was || fails >= 2 || Date.now() - msg.sentAt > 10000)) return 'gone';
      if (rr.ok && rr.body) { if(!bindTask(msg,rr.headers.get('X-Premier-Task-Id'))){await rr.body.cancel();return 'gone';} await readLines(rr.body, msg.id, handle); if (isFin()) return 'done'; }
    } catch {}
    finally { ra.signal.removeEventListener('abort', off); NET.delete(msg.id); }
    if (ra.signal.aborted) break;
    if (pos() > was) fails = 0; // что-то дошло — связь была, считаем попытки заново
    else if (++fails >= 45) return 'lost';
    await new Promise((resolve) => {
      const end = () => { clearTimeout(timer); ra.signal.removeEventListener('abort', end); resolve(); };
      const timer = setTimeout(end, 2000); ra.signal.addEventListener('abort', end, { once: true });
    });
  }
  return 'stop';
}
function bindTask(msg, id) {
  if (!id) return true; // older servers and proxies without the header
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id)) return false;
  if (msg.taskId) return msg.taskId === id;
  msg.taskId = id; msg.checkFiles = true;
  persistLocal();
  return true;
}
async function continueTask(c,parent){
  if(window.AgentControl?.editing?.())return;
  if(cur()!==c||c.msgs.at(-1)!==parent||busyMap.has(c.id)||!parent.taskId)return;
  if(!curModel()||!c.msgs.some(x=>x.r==='u'))throw new Error('Missing context');
  if(window.AgentControl&&window.AgentControl.mode(c)!=='agent'){toast('Для продолжения задачи выбери режим «Агент».');return;}
  const msg={id:uid(),r:'a',t:''};
  c.msgs.push(msg);
  try{await stream(c,msg,false,parent);}
  finally{
    if(!msg.taskId && !msg.t && c.msgs.at(-1)===msg){
      c.msgs.pop();save();render();if(msg.err)toast(msg.err);
    }
  }
}
async function stream(c, msg, resumed, parent=null, queued=null) {
  const acUI=window.AgentControl,runMode=parent?'agent':acUI?.mode(c)||'agent';
  if(!resumed){delete msg.steer;if(queued)msg.queued=true;}
  if(!resumed){delete msg.workPlan;delete msg.taskId;delete msg.checkFiles;}
  const model = curModel();
  if (!model && !resumed) { msg.err = 'Модель не выбрана.'; delete msg.pendingGen; save(); render(); return; }
  const effort = !resumed && typeof chatEffortUI !== 'undefined' ? chatEffortUI.value(model) : undefined;
  const quotedCost = !resumed && model?.messageCost != null ? chatEffortUI.cost(model) : undefined;
  if (!resumed) { msg.effort = effort; delete msg.effortFallback; }
  const pinned = PremierArtifact.forChat(c, msg.id);
  msg.artifactParent = pinned ? { mid: pinned.mid, k: pinned.k } : null;
  if (!resumed && typeof PremierLogos !== 'undefined') msg.brandKey=PremierLogos.resolve(model);
  msg.m = resumed ? (msg.m || (model && model.name) || '') : model.name;
  const record = msg, previousError = resumed && msg.err !== GEN_LOST ? msg.err : null;
  // После перезагрузки сервер отдаёт поток с нуля. Не затираем уже показанное, пока не догоним его.
  if (resumed && !emptyAnswer(record)) {
    record.live = true; delete record.err;
    msg = { ...record };
  }
  msg.live = true; msg.thinking = true; msg.t = ''; SHOWN.set(msg, 0);
  if (!resumed || !msg.sentAt) msg.sentAt = Date.now(); delete msg.dur;
  delete msg.err; delete msg.cancelled; delete msg.diag; delete msg.validation; delete msg.timeline; delete msg.steps; delete msg.sources; delete msg.think; delete msg.thinkMs; delete msg.runs; delete msg.gens; delete msg.vids; delete msg.assets; delete msg.vprog; delete msg.drawAt; delete msg.agops; delete msg.cfiles; delete msg.more;
  msg.stepOn = false;
  msg.pendingGen = resumed ? (msg.pendingGen || Date.now()) : Date.now();
  liveMap.set(c.id, record);
  persistLocal(); // отметка «ответ готовится» должна пережить закрытие вкладки: по ней ответ дочитывается при следующем входе
  const history = resumed ? [] : buildHistory(c.msgs.filter((x) => x !== msg && (!x.err || (x.r === 'a' && x.t && !x.pendingGen)) && !x.cancelled && (x.t || x.files?.length || x.images?.length || x.agops?.length || x.fsops?.length))).slice(-40);
  // Старые большие версии не должны раздувать транспорт. Последнее сообщение
  // пользователя не обрезаем; закреплённый исходник передаётся отдельно.
  while (history.length > 1 && JSON.stringify(history).length > 8 * 1024 * 1024) history.shift();
  const proj = S.projects.find((p) => p.id === c.proj);
  const ac = new AbortController(); busyMap.set(c.id, ac);
  if (!resumed) pushNow(c.id); // вопрос сразу уходит на сервер, а не после ответа: он не пропадёт, если страницу закроют
  let thinkAt = 0; // Нужен и после try: ответ только с reasoning не должен ломать завершение.
  let first = true, pending = false, shown = 0;
  let fin = false, lost = false, canResume = false, reset = false;
  let raw = '', srvThink = '', inThink = '', applied = 0;
  const setThink = () => { const t = srvThink + (inThink ? (srvThink ? '\n' : '') + inThink : ''); if (t) { msg.think = t; thinkAt ||= Date.now(); } };
  const tb = () => { if (c.id === S.cur) toBottom(); };
  const paint = () => {
    pending = false;
    if (!msg.live || msg !== record) return;
    if (c.id !== S.cur) { shown = msg.t.length; SHOWN.set(msg, shown); return; } // ответ закончился или чат в фоне — его DOM сейчас не отображается, скролл не трогаем
    const el = document.querySelector(`[data-id="${msg.id}"] .atl-tail`) || document.querySelector(`[data-id="${msg.id}"] .md`);
    // Плавный вывод: за кадр добавляем часть «хвоста», который ещё не показан. Большой хвост догоняем сразу.
    const full = msg.t, back = full.length - shown;
    shown = back <= 0 ? full.length : shown + (back > 600 ? back - 300 : Math.max(2, Math.ceil(back / 6)));
    if (shown < full.length && /[\uD800-\uDBFF]/.test(full[shown - 1] || '')) shown++;
    SHOWN.set(msg, shown);
    const vis = full.slice(0, shown);
    if (el?.classList?.contains('atl-tail')) window.AgentTimeline.paint(msg,el,vis);
    else if (el) el.innerHTML = md(vis, msg.id, msg.sources) + (vis ? '<span class="cursor"></span>' : '');
    const tb = document.querySelector(`[data-id="${msg.id}"] .think-b`);
    if (msg.think && !tb) renderChat(); else if (tb && msg.think && tb.textContent !== msg.think.trim()) { const atEnd = tb.scrollHeight - tb.scrollTop - tb.clientHeight < 30; tb.textContent = msg.think.trim(); if (atEnd) tb.scrollTop = tb.scrollHeight; }
    followArt(msg);
    if (shown < msg.t.length && !pending) { pending = true; requestAnimationFrame(paint); }
  };
  // Строка «Модель думает» закрывается, как только пришло что-то, кроме самого ожидания.
  const endWait = () => { const w = msg.steps?.at(-1); if (w && w.s === 'waiting' && w.from && !w.end) w.end = Date.now(); };
  const handle = (o) => { applied++; msg.lastAt = Date.now();
    if (o.fin) { fin = true; return; }
    if(o.control&&acUI){
      if(o.control.taskId&&!bindTask(record,o.control.taskId))return;
      acUI.event(msg,o.control);record.steer=msg.steer;
      if(c.id===S.cur){acUI.paint();renderChat();tb();}return;
    }
    if(o.workPlan && window.AgentPlanner){
      if(window.AgentPlanner.accept(msg,o.workPlan)){
        endWait();msg.thinking=false;shown=msg.t.length;SHOWN.set(msg,shown);
        if(msg===record&&c.id===S.cur){renderChat();tb();}
      }
      return;
    }
    if(o.tl && window.AgentTimeline){
      endWait();
      if(o.tl.tool){shown=msg.t.length;SHOWN.set(msg,shown);msg.thinking=false;}
      window.AgentTimeline.event(msg,o.tl);
      if(msg===record&&c.id===S.cur){renderChat();tb();}
      return;
    }
    if(msg.timeline)window.AgentTimeline?.link(msg,o);
    if (o.s !== 'waiting' && !o.bill && !o.diag && !o.src) endWait();
    if (o.reset) {
      reset = true;
      raw = ''; inThink = ''; msg.t = ''; first = true; shown = 0; SHOWN.set(msg, 0);
      if (A.mid === msg.id) closeArt();
      renderChat();
    } else if (o.t) {
      raw += o.t;
      const tm = raw.match(/^\s*<think>([\s\S]*?)(<\/think>\s*|$)/);
      if (tm) { inThink = tm[1]; msg.t = tm[2] ? raw.slice(tm[0].length) : ''; setThink(); }
      else msg.t = raw.trim() && '<think>'.startsWith(raw.trimStart()) ? '' : raw;
      if (msg !== record && msg.t && msg.t.startsWith(record.t)) {
        shown = record.t.length; msg = Object.assign(record, msg); SHOWN.set(msg, shown);
      }
      if (msg.t && msg.think && !msg.thinkMs) { msg.thinkMs = Date.now() - thinkAt; renderChat(); }
      if ((first && msg.t) || (msg.stepOn && msg.t)) { first = false; msg.thinking = false; msg.stepOn = false; renderChat(); }
      if (!pending) { pending = true; requestAnimationFrame(paint); }
    } else if (o.effortFallback) {
      msg.effortFallback = true;
      if (!resumed) toast('Провайдер отклонил уровень. Повторяю запрос без настройки глубины.', 'warn');
    } else if (o.r) {
      srvThink += o.r; setThink(); msg.thinking = false;
      if (msg.stepOn && msg.steps?.at(-1)?.s === 'waiting') { msg.stepOn = false; renderChat(); }
      if (!pending) { pending = true; requestAnimationFrame(paint); }
    } else if (o.bview) { brView(o.bview, c.id === S.cur);
    } else if (o.bask) { brAsk(o.bask, c.id === S.cur);
    } else if (o.fs) {
      // Дочитывание после перезагрузки не даёт права снова менять файлы.
      if (!resumed && !msg.fsops?.some((op) => op.id === o.fs.cid)) fsHandle(o.fs, msg);
    } else if (o.ag) {
      if(msg!==record && o.ag.ask){record.agops=msg.agops ||= [];}
      agHandle(o.ag, msg);
    } else if (o.agres) { agResult(o.agres, msg);
    } else if (o.asset) {
      (msg.assets ||= []).push(o.asset); msg.stepOn = false; renderChat(); tb();
    } else if (o.img) {
      (msg.gens ||= []).push(o.img); msg.stepOn = false; delete msg.drawAt; renderChat(); tb();
    } else if (o.vid) {
      (msg.vids ||= []).push(o.vid); msg.stepOn = false; delete msg.drawAt; delete msg.vprog; renderChat(); tb();
    } else if (o.vp != null) {
      msg.vprog = o.vp; const b = document.querySelector('.gen.draw .dbar i'); if (b) b.style.width = Math.max(3, o.vp) + '%';
    } else if (o.run) {
      const prev=msg.agops?.at(-1); (msg.runs ||= []).push({...o.run,afterOps:msg.agops?.length||0,approval:prev?.name==='run_python'&&prev.state==='run'?prev.id:null}); msg.stepOn = false; renderChat(); tb();
    } else if (o.more) {
      msg.more = 1; // шаги с инструментами закончились — под ответом появится кнопка «Продолжить»
    } else if (o.cfiles) {
      msg.cfiles = o.cfiles; msg.stepOn = false; renderChat(); tb();
    } else if (o.s === 'waiting' && o.ms != null) {
      const w = msg.steps?.at(-1), from = Date.now() - o.ms;
      if (w && w.s === 'waiting' && w.from && !w.end) Object.assign(w, { q: o.q, ms: o.ms, from: Math.min(w.from, from) });
      else (msg.steps ||= []).push({ s: 'waiting', q: o.q, ms: o.ms, from });
      msg.stepOn = true; renderChat();
    } else if (o.s === 'ok') { const ch = (msg.steps || []).filter((x) => x.s === 'check').pop(); if (ch) ch.ok = true; msg.stepOn = false; renderChat(); }     else if (o.s) { (msg.steps ||= []).push({ s: o.s, q: o.q }); msg.stepOn = o.s !== 'fail'; renderChat(); tb(); }
    else if (o.src) msg.sources = o.src;
    else if (o.bill) { BILL = o.bill; renderPlan(); }
    else if (o.validation) { msg.validation = o.validation; renderChat(); }
    else if (o.diag && bindTask(msg,o.diag.taskId)) msg.diag = o.diag;
    else if (o.e) msg.err = o.e; // Дочитываем bill/diag после ошибки.
  };
  render(); if (c.id === S.cur) toBottom(!resumed&&!queued?.auto);
  const none = () => emptyAnswer({ ...msg, steps: null });
  const cancelled = () => { msg.cancelled = true; if (!msg.t) msg.t = 'Генерация остановлена.'; };
  const resume = async () => {
    const ra = new AbortController(); resumeMap.set(c.id, ra);
    const st = await tryResume(msg, () => applied, handle, ra, () => fin);
    resumeMap.delete(c.id);
    if (msg !== record) {
      if (record.t && (!msg.t || (!reset && msg.t.length < record.t.length))) {
        msg.t = record.t; if(record.timeline)msg.timeline=record.timeline;
        if (st === 'done') msg.err ||= GEN_CUT;
      }
      msg = Object.assign(record, msg);
    }
    if (st === 'done') {
      msg._resumed = true;
      if (msg.diag?.taskStatus === 'interrupted') msg.err ||= GEN_CUT;
      else if (msg.diag?.outcome === 'cancelled') cancelled();
      else if (none() && !msg.err) msg.err = 'Модель вернула пустой ответ.';
    } else if (st === 'stop') cancelled();
    else if (st === 'lost') { lost = true; msg.err ||= previousError || GEN_LOST; }
    return st;
  };
  try {
    if (resumed) {
      if (await resume() === 'gone') msg.err ||= previousError || (none() ? GEN_GONE : GEN_CUT);
    } else {
      const folderInfo = runMode==='agent'&&!queued?await fsInfo():null;
      if (ac.signal.aborted) throw ac.signal.reason;
      canResume = navigator.onLine !== false;
      NET.set(msg.id, { at: Date.now(), cut: () => { msg.stale = true; ac.abort(); } });
      const r = await fetch('/api/chat', { method: 'POST', signal: ac.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        ...(acUI?{control:1,runMode}:{}),...(queued?{queue:{cid:queued.cid,id:queued.id,rev:queued.rev}}:{}),...(window.AgentTimeline?{timeline:1}:{}), ...(window.AgentPlanner?{planner:1}:{}), model: model.id, quotedCost, ...(effort ? {effort} : {}), messages: history, ...(parent?{continueTools:1,continueFrom:parent.taskId,parentMid:parent.id}:{}), instructions: proj?.instructions || '', ...(proj?.files?.length ? { knowledge: proj.files.map((x) => ({ name: x.name, text: x.text })) } : {}), ...(typeof toolModes !== 'undefined' ? toolModes.request() : {web:!!(S.web && CFG.search)}), img: !!S.img, mid: msg.id,
        ...(pinned ? { currentArtifact: { source: pinned.source } } : {}),
        ...(folderInfo ? { folder: folderInfo } : {}), ...(!queued && runMode==='agent' && agUsable() ? { agent: true, agentAuto: AG.auto } : {}), ...(typeof toolModes==='undefined' && clUsable() ? {cloud:true} : {}), ...(!queued && runMode==='agent' && (agUsable() || clUsable()) ? { agentFull: agFull() } : {}),
      }) });
      if (r.status === 401) { canResume = false; toLogin(); throw new Error('Ошибка сервера ' + r.status); }
      if (!r.ok) {
        canResume = r.status === 409 || [502, 503, 504].includes(r.status);
        const j = await r.json().catch(() => ({ error: r.status === 413 ? 'Запрос слишком большой — уберите часть вложений или начните новый чат' : r.status >= 502 && r.status <= 504 ? 'Сервер Premier временно недоступен — повторите через минуту' : 'Ошибка сервера ' + r.status }));
        if (j.code === 'maintenance') canResume = false;
        if (j.code === 'price_changed') await loadModels();
        if (j.code === 'limit' && j.weekly) {
          j.error = WeeklyUI.blocked(j.resetsAt, BILL?.resets?.on);
          loadBill().then(() => growthOut(j));
        }
        else if (j.code === 'limit' && j.heavy) { limitHeavy(); loadBill(); }
        else if (j.code === 'limit' && typeof growthOut === 'function') loadBill().then(() => availableFreeModel() ? limitHeavy() : growthOut(j));
        else if (j.code === 'limit' || j.code === 'model') { setTimeout(() => openPlans(j.error), 300); loadBill(); }
        throw new Error(j.error || 'Ошибка сервера ' + r.status);
      }
      bindTask(msg,r.headers.get('X-Premier-Task-Id'));
      if(queued)acUI?.accepted(c);
      canResume = true;
      const type = r.headers.get('content-type') || '';
      if (!r.body || type.includes('text/html')) throw new Error(GEN_CUT);
      const ndjson = type.includes('ndjson');
      await readLines(r.body, msg.id, handle, ndjson);
      if (ndjson && !fin) throw new Error(GEN_CUT);
      if (msg.diag?.taskStatus === 'interrupted') msg.err ||= GEN_CUT;
      else if (msg.diag?.outcome === 'cancelled') cancelled();
      else if (!msg.err && !msg.t && !msg.gens?.length && !msg.vids?.length && !msg.cfiles?.files?.length && !msg.fsops?.some((o) => o.op) && !msg.agops?.some((o) => o.write)) msg.err = 'Модель вернула пустой ответ.';
    }
  } catch (e) {
    if (ac.signal.aborted && !msg.stale) cancelled();
    else {
      // Даже если POST оборвался до заголовков, он мог дойти. Повторяем только GET по тому же id.
      let st;
      if (canResume && msg.live && msg.id && !fin) {
        persistLocal();
        st = await resume();
        if (st === 'done' && !msg.cancelled) toast('Соединение восстановлено', 'ok');
      }
      if (!st || st === 'gone') msg.err ||= !none() ? GEN_CUT : (/Failed to fetch|network/i.test(e.message || '') ? 'Не удалось подключиться к серверу — проверьте сеть и нажмите «Повторить».' : (e.message || 'Не удалось получить ответ.'));
    }
  }
  fsCancel(msg); busyMap.delete(c.id); liveMap.delete(c.id); NET.delete(msg.id); msg.live = false; msg.thinking = false; msg.stepOn = false; delete msg.stale;
  if(fin && !msg.more && !msg.err && !msg.cancelled && msg.diag?.taskStatus==='completed') delete msg.checkFiles;
  if (!lost) delete msg.pendingGen;
  else setTimeout(() => { if (msg.pendingGen && !document.hidden && navigator.onLine !== false) startPendingResume(); }, 30000);
  if (msg.sentAt && !resumed && !msg.err && !msg.cancelled) msg.dur = Date.now() - msg.sentAt;
  if (!msg.err && !msg.cancelled && (!ac.signal.aborted || msg._resumed === true) && (!msg.validation || msg.validation.status === 'passed')) {
    const versions = PremierArtifact.extract(msg.t);
    for (let k = versions.length - 1; k >= 0; k--) {
      if (versions[k].valid) {
        c.artifactRef = { mid: msg.id, k };
        if (msg.diag?.artifactMode === 'edit' && S.cur === c.id) showArt(msg.id, k, 'preview');
        break;
      }
    }
  }
  if (msg.think && !msg.thinkMs && thinkAt) msg.thinkMs = Date.now() - thinkAt;
  if (A.follow && A.mid === msg.id) { A.follow = false; const a = getArts(msg.t)[A.k]; if (a) showArt(msg.id, A.k, 'preview', { inspect: !!msg.validation && msg.validation.status !== 'passed' }); }
  if(queued&&!msg.taskId&&!msg.pendingGen&&!msg.t&&c.msgs.at(-1)===msg&&c.msgs.at(-2)?.r==='u'){
    c.msgs.splice(-2);if(msg.err&&c.id===S.cur)toast(msg.err,'warn');
  }
  if (settleRemote(c.id)) { prep(); if (A.open && !findMsg(A.mid)) closeArt(); } // пока шёл ответ, чат дополнили на другом устройстве
  save(); render();
  if (c.id === S.cur) toBottom();
  acUI?.finish(c,msg);
}
async function stop(chatId) {
  const cid=chatId||S.cur,lm=liveMap.get(cid),ac=busyMap.get(cid);
  if(!lm?.id)return;
  try {
    const r=await fetch('/api/chat/stop',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({mid:lm.id,taskId:lm.taskId}),signal:globalThis.AbortSignal?.timeout?.(8000)});
    const result=await r.json();
    if(!r.ok || !(result.accepted===true || (!lm.taskId && result.accepted===undefined && result.ok===true)))throw Error();
    if(liveMap.get(cid)===lm && busyMap.get(cid)===ac){lm.cancelled=true;ac?.abort();resumeMap.get(cid)?.abort();}
  }catch{if(liveMap.get(cid)===lm)toast('Остановка не подтверждена','warn');}
}

// Соединение молчит (нет даже «#kb») — оно мертво, хотя браузер об этом не сообщил (телефон был в фоне, сменилась сеть):
// рвём его сами и дочитываем ответ с того же места.
const cutStale = (ms) => { for (const lm of liveMap.values()) { const n = NET.get(lm.id); if (lm.live && n && Date.now() - n.at > ms) { n.at = Date.now(); n.cut(); } } };
const keepPartial = () => { if (anyBusy()) persistLocal(); };
window.addEventListener('pagehide', keepPartial);
document.addEventListener('visibilitychange', () => { if (document.hidden) keepPartial(); else { cutStale(40000); startPendingResume(); } });
window.addEventListener('online', () => { cutStale(20000); startPendingResume(); });
setInterval(() => { if (!document.hidden) cutStale(60000); }, 15000);
// остаток дневного лимита есть, но на выбранную модель его не хватает (quota.blocked или отказ сервера с heavy)
const limitHeavy = () => toast(openFreeModels()
  ? 'Для этой модели не хватает лимита. Выберите модель без списаний.'
  : 'Оставшегося лимита не хватает для этой модели. Выберите модель полегче или дождитесь обновления лимита.', 'warn');
function send(t,queued=null,holdQueue=false) {
  if(window.AgentControl?.editing())return;
  if (composerDrafts.sync() || (t !== $('q').value && composerDrafts.protect())) return;
  if (typeof micBeforeSend === 'function' && micBeforeSend(t)) return;
  t = t.trim();
  const files = PEND.filter((x) => x.kind === 'file' && x.text != null), images = PEND.filter((x) => x.kind === 'img' && x.url);
  if ((!t && !files.length && !images.length) || busyMap.has(S.cur) || !MODELS.length) return;
  if (PEND.some((x) => x.loading)) { toast('Подождите, файлы ещё читаются'); return; }
  if (images.length && !curModel()?.vision) { toast('Эта модель не понимает картинки — выберите другую', 'bad'); return; }
  const cm = curModel();
  if (cm && locked(cm)) { explainModelLock(cm); return; }
  // лимит: сервер отдаёт только проценты и модели, на которые сейчас не хватает остатка (с учётом запаса, бонуса и автосброса)
  const q = BILL && BILL.quota;
  if (q?.weekly && cm) {
    // Let the server recheck a stale block after the reset.
    const price = chatEffortUI.cost(cm);
    if (price !== 0 && q.ends > Date.now() && (q.out || q.blocked.includes(cm.id))) {
      growthOut({ weekly: true, error: WeeklyUI.blocked(q.ends, BILL.resets?.on) });
      return;
    }
  } else if (q && cm && (q.out || q.blocked.includes(cm.id))) {
    if (!q.out) { limitHeavy(); return; }
    const out = 'Дневной лимит исчерпан. Он обновится в полночь по Москве.';
    if (typeof growthOut === 'function') growthOut({ resetsAt: BILL.resetsAt, error: out }); else openPlans(out);
    return;
  }
  let c = cur();
  if (!composerDrafts.commitEdit(c)) return;
  const title = t || files[0]?.name || 'Картинка';
  if (!c) { c = { id: uid(), title: title.length > 42 ? title.slice(0, 42) + '…' : title, proj: S.proj, msgs: [] }; window.AgentControl?.init(c); S.chats.unshift(c); S.cur = c.id; }
  else if (S.chats[0] !== c) { S.chats.splice(S.chats.indexOf(c), 1); S.chats.unshift(c); }
  const um = { id: uid(), r: 'u', t };
  if (files.length) um.files = files.map((f) => ({ name: f.name, size: f.size, text: f.text }));
  const ups = typeof clUsable === 'function' && clUsable() ? PEND.filter((x) => x.up).map((x) => x.up) : []; // эти файлы уже лежат в облачном компьютере
  if (ups.length) um.up = ups;
  if (images.length) um.images = images.map((x) => x.url);
  if (PICK) { um.pick = PICK; PICK = null; renderPick(); }
  if (typeof micStop === 'function') micStop(true); // диктовка заканчивается: дораспознанные слова не должны вернуться в пустое поле
  c.msgs.push(um); PEND = []; renderAtts();
  const a = { id: queued?.id||uid(), r: 'a', t: '' }; if(holdQueue)a.holdQueue=true; c.msgs.push(a);
  $('q').value = ''; composerDrafts.sent(); grow(); save(); stream(c, a,false,null,queued);
}
function grow() {
  const q = $('q'), m = $('mirror'); m.style.width = q.clientWidth + 'px'; m.style.font = getComputedStyle(q).font; m.textContent = q.value + ' ';
  const h = Math.max(26, Math.min(200, m.scrollHeight)); q.style.height = h + 'px'; q.style.overflowY = m.scrollHeight > 200 ? 'auto' : 'hidden';
}
function switchTo(fn) {
  const col = $('col'); closeArt(); col.classList.add('fade'); fn(); renderSide(); renderTop();
  setTimeout(() => { markSeen(); renderChat(); renderSend(); toBottom(true); col.classList.remove('fade'); }, 150);
}
function closeMobile() { $('side').classList.remove('mopen'); $('overlay').classList.remove('on'); }
function flash(b) { b.innerHTML = '<svg class="pop"><use href="#i-check"/></svg>'; setTimeout(() => (b.innerHTML = '<svg class="pop"><use href="#i-copy"/></svg>'), 1200); }
