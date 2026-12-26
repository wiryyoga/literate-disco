// Keep registry data out of chat sync, model history and local storage.
const TaskCard = (() => {
  const en = document.documentElement.lang === 'en';
  const tr = (ru, us) => en ? us : ru;
  const states = new WeakMap();
  const valid = id => /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(id);
  const eligible = m => m.r === 'a' && valid(m.taskId) && (m.live ? resumeMap.has(cur()?.id) :
    m.more || m.err || m.cancelled || m.checkFiles || m.pendingGen || (m.diag?.outcome && m.diag.outcome !== 'complete'));
  const allowed = f => f.available === true && typeof f.url === 'string' &&
    /^\/(?:api\/cloud\/file\?path=~%2F[^&#\s]+|api\/files\/[a-f0-9]{16}\/[^/?#\\]+\?dl=1|a\/[a-f0-9]{32}\/model\.glb)$/.test(f.url);
  const reasons = {
    invalid_exe: tr('Не подтверждён формат Windows EXE','Windows EXE format not verified'),
    changed: tr('Файл изменён','File changed'), too_large: tr('Слишком большой файл','File too large'),
    cloud_off: tr('Облако отключено','Cloud disabled'), missing_or_unsafe: tr('Файл недоступен','File unavailable')
  };
  const size = n => new Intl.NumberFormat(en?'en-US':'ru-RU').format(n) + tr(' Б',' B');
  function paint(s) {
    const box = s.box;
    if (!box?.isConnected) return;
    const running = s.row?.status === 'running' || s.row?.cloudOperation;
    const files = s.row?.files || [];
    // Keep media previews and ZIP links; prefer revalidated registry buttons for exact duplicates.
    const host=box.closest?.('.task-work');
    if(host){
      const urls=new Set(files.filter(allowed).map(f=>f.url));
      for(const link of host.querySelectorAll('.outs a.ofile[download]'))link.hidden=urls.has(link.getAttribute('href'));
    }
    const offer = s.row?.canContinue && !running && !s.m.live && cur()?.msgs.at(-1)===s.m;
    box.hidden = !offer && !files.length && !running && !s.error;
    if (box.hidden) { box.replaceChildren(); return; }
    const title = host && !s.error && !running ? tr('Результаты','Results') : s.error ? tr('Не удалось проверить файлы','Could not check files') :
      running ? tr('Задача ещё выполняется','Task still running') :
      s.row.status === 'completed' ? tr('Задача завершена','Task completed') :
      s.row.status === 'cancelled' ? tr('Задача отменена','Task cancelled') :
      tr('Работа не завершена','Task incomplete');
    const count = files.filter(allowed).length;
    box.innerHTML = `<header><strong>${title}</strong><button type="button" data-refresh>${tr('Обновить','Refresh')}</button></header>` +
      (files.length ? `<small>${tr('Доступно для скачивания','Available to download')}: ${count} / ${files.length}</small>` : '') +
      files.map((f,i) => `<div class="task-file"><span><bdi>${esc(f.name)}</bdi><small>${size(f.size)}</small></span>` +
        (allowed(f) ? `<button type="button" data-file="${i}">${tr('Скачать','Download')} ↓</button>` :
          `<small>${Object.hasOwn(reasons,f.reason) ? reasons[f.reason] : reasons.missing_or_unsafe}</small>`) + `</div>`).join('');
    if(offer)box.innerHTML+=`<footer><button data-continue type="button" ${s.starting?'disabled':''}>${tr('Продолжить задачу','Continue task')}</button><small>${tr('Новый ответ по тарифу. Команды, Python и правки файлов потребуют подтверждения.','New response at your plan rate. Commands, Python and file edits require confirmation.')}</small></footer>`;
    if(s.note)box.innerHTML+=`<small role="status">${esc(s.note)}</small>`;
    if(s.busy||s.starting)for(const b of box.querySelectorAll?.('button')||[]) b.disabled=true;
    box.onclick = e => {
      const b = e.target.closest('button'); if (!b || s.busy || s.starting) return;
      e.stopPropagation();
      if('continue' in b.dataset){begin(s);return;}
      const f = files[b.dataset.file];
      if (!f) s.attempt = 0;
      refresh(s, f);
    };
  }
  async function begin(s){
    if(!current(s)||s.busy||s.starting||!s.row?.canContinue)return;
    const c=cur();if(c.msgs.at(-1)!==s.m||busyMap.has(c.id)||s.m.live)return;
    s.starting=true;s.note='';paint(s);
    try{
      const r=await fetch('/api/chat/task?taskId='+s.id+'&replayPlan=1',{cache:'no-store',signal:AbortSignal.timeout(12000)});
      if(!r.ok)throw new Error();
      const row=await r.json();
      if(!current(s)||cur()!==c||c.msgs.at(-1)!==s.m||busyMap.has(c.id))return;
      if(row.taskId!==s.id||row.mid!==s.m.id||!row.replayPlan)throw new Error();
      s.row={files:row.files,status:row.status,cloudOperation:row.cloudOperation,canContinue:row.canContinue};
      if(!row.canContinue||row.replayPlan.blockedBy){
        s.note=tr('Продолжение недоступно. Проверьте файлы, процессы и состояние задачи.','Cannot continue. Check files, processes and task status.');return;
      }
      await continueTask(c,s.m);
    }catch{s.note=tr('Не удалось продолжить. Обновите карточку.','Could not continue. Refresh this card.');}
    finally{s.starting=false;if(current(s))paint(s);}
  }
  function current(s) {
    return s.box?.isConnected && s.m.taskId === s.id && states.get(s.m) === s && eligible(s.m) && cur()?.msgs.includes(s.m);
  }
  async function refresh(s, selected) {
    if (!current(s) || s.busy) return;
    clearTimeout(s.timer); s.busy = true;
    const ac = new AbortController(), timeout = setTimeout(() => ac.abort(), 12000);
    s.box.setAttribute('aria-busy','true');
    for(const b of s.box.querySelectorAll?.('button')||[]) b.disabled=true;
    try {
      const r = await fetch('/api/chat/task?taskId=' + s.id, {cache:'no-store',signal:ac.signal});
      if (!r.ok) throw new Error();
      const row = await r.json();
      if (row.taskId !== s.id || row.mid !== s.m.id || !Array.isArray(row.files)) throw new Error();
      if (!current(s)) return;
      s.row = {files:row.files,status:row.status,cloudOperation:row.cloudOperation,canContinue:row.canContinue}; s.error = false;s.note='';
      if(row.workPlan)globalThis.AgentPlanner?.restore(s.m,row);
      if (selected) {
        const f = row.files.find(x => x.fileId === selected.fileId);
        if (f && allowed(f) && f.url === selected.url && f.registeredAt === selected.registeredAt) {
          const a = document.createElement('a'); a.download = f.name; a.href = f.url; a.click();
        } else toast(tr('Список файлов изменился. Проверьте его ещё раз.','Files changed. Review the updated list.'));
      }
    } catch { s.row = null; s.error = true; }
    finally {
      clearTimeout(timeout); s.busy = false;
      if (current(s)) {
        s.box.removeAttribute('aria-busy'); paint(s);
        if ((s.row?.status === 'running' || s.row?.cloudOperation || s.error) && s.attempt < (s.error ? 2 : 45)) {
          s.timer = setTimeout(() => refresh(s), Math.min(15000, 2000 * ++s.attempt));
        }
      }
    }
  }
  let visibleChat;
  function mount(c, col) {
    const switched = visibleChat !== c; visibleChat = c;
    for (const box of col.querySelectorAll('[data-task-slot]')) {
      const m = c.msgs[box.dataset.taskSlot]; if (!m || !eligible(m)) continue;
      let s = states.get(m);
      if (!s || s.id !== m.taskId) {
        s = {id:m.taskId,m,attempt:0}; states.set(m,s);
      }
      const previous = s.box; s.box = box; paint(s);
      if (!previous || (!s.busy && !s.row && !s.error) || switched || s.live !== m.live) {
        s.live = m.live; refresh(s);
      }
    }
  }
  function recheck() {
    for (const m of cur()?.msgs || []) {
      const s = states.get(m); if (s && (s.error || s.row?.status === 'running' || s.row?.cloudOperation) && current(s)) { s.attempt = 0; refresh(s); }
    }
  }
  window.addEventListener('online', recheck);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) recheck(); });
  const phases = {
    inspect:tr('Просмотр файлов','Inspect files'), write:tr('Создание файлов','Create files'),
    edit:tr('Правка файлов','Edit files'), organize:tr('Организация проекта','Organize project'),
    remove:tr('Удаление','Delete files'), build:tr('Сборка проекта','Build project'),
    test:tr('Запуск тестов','Run tests'), install:tr('Установка зависимостей','Install dependencies'),
    command:tr('Команда терминала','Terminal command'), python:'Python',
    publish:tr('Публикация','Publish site'), preview:tr('Предпросмотр','Preview'), other:tr('Действие','Operation')
  };
  function phase(o){
    if(o.name!=='computer_run')return ({computer_read:'inspect',computer_list:'inspect',computer_write:'write',computer_edit:'edit',computer_move:'organize',computer_mkdir:'organize',computer_delete:'remove',computer_preview:'preview',computer_publish:'publish',run_python:'python'})[o.name]||'other';
    const cmd=String(o.args?.command||'').trimStart();
    if(/^(?:npm (?:run )?test|pytest|node --test|ctest|python3? -m pytest)\b/.test(cmd))return 'test';
    if(/^(?:npm (?:ci|install|i)|(?:python3? -m )?pip3? install)\b/.test(cmd))return 'install';
    return /^(?:(?:x86_64-w64-mingw32-)?(?:gcc|g\+\+|clang\+\+)|cmake|make|ninja|npm run build)(?:\s|$)/.test(cmd)&&!cmd.includes('--version')?'build':'command';
  }
  const labels={ok:tr('Готово','Done'),run:tr('В работе','Running'),ask:tr('Нужно разрешение','Approval needed'),err:tr('Ошибка','Failed'),timeout:tr('Время вышло','Timed out'),no:tr('Отклонено','Declined'),unknown:tr('Нет подтверждения','Unconfirmed'),skipped:tr('Пропущено','Skipped'),retry_limit:tr('Лимит попыток','Retry limit'),cancelled:tr('Отменено','Cancelled'),bg:tr('Запущено в фоне','Started in background')};
  const active=m=>m.fsops?.length||m.agops?.length||m.runs?.length||m.cfiles?.files?.length||m.cfiles?.dirs?.length||(m.live&&m.stepOn&&m.steps?.at(-1)?.s==='code');
  function groups(m){
    const list=[], ops=m.agops||[], runs=m.runs||[];
    function add(kind,state,exit){
      const last=list.at(-1);
      if(last&&last.kind===kind&&last.state===state&&state==='ok')last.n++;
      else list.push({kind,state,exit,n:1});
    }
    let j=0;
    for(let i=0;i<=ops.length;i++){
      while(j<runs.length && (i===ops.length||runs[j].afterOps<=i)){
        const r=runs[j++];add('python',r.timeout?'timeout':r.exit===0?'ok':Number.isInteger(r.exit)?'err':'unknown',r.exit);
      }
      const o=ops[i];if(!o)continue;
      if(o.name==='run_python'&&['ok','err'].includes(o.state)&&runs.some(r=>r.approval===o.id))continue;
      let state=agDisplayState(m,o);const d=o.diagnostics;
      if(state==='err'&&['cancelled','timeout'].includes(d?.reason))state=d.reason;
      if(state==='ok'&&d?.pid)state='bg';
      if(state==='ok'&&Number.isInteger(d?.exitCode)&&d.exitCode!==0)state='err';
      add(phase(o),Object.hasOwn(labels,state)?state:'unknown',d?.exitCode);
    }
    if(m.live&&m.stepOn&&m.steps?.at(-1)?.s==='code'&&!ops.some(o=>o.name==='run_python'&&o.state==='run'))add('python','run');
    return list;
  }
  function work(m,i){
    const rows=groups(m), ask=m.fsops?.some(o=>o.state==='ask')||rows.some(x=>x.state==='ask'), bad=m.fsops?.some(o=>o.state==='err')||rows.some(x=>['err','timeout','retry_limit','no','unknown','cancelled'].includes(x.state));
    const status=m.diag?.taskStatus;
    const partial=m.more||m.err||m.pendingGen||['partial','interrupted'].includes(status);
    const title=m.live?(ask?labels.ask:tr('Выполняется','In progress')):
      m.cancelled||status==='cancelled'?tr('Остановлено','Stopped'):
      status==='failed'?tr('Не удалось завершить','Task failed'):
      partial?tr('Работа не завершена','Task incomplete'):
      bad?tr('Есть замечания','Needs attention'):status==='completed'?tr('Задача завершена','Task completed'):tr('Ход работы','Task activity');
    const mood=m.live&&!ask?'running':m.cancelled||status==='cancelled'?'idle':bad||partial||ask||status==='failed'?'attention':status==='completed'?'done':'idle';
    const time=m.live&&Number.isFinite(m.sentAt)?`<small data-wl-from="${m.sentAt}" data-wl-ms="0">${waitFmt(Date.now()-m.sentAt)}</small>`:m.dur?`<small>${waitFmt(m.dur)}</small>`:'';
    const line=x=>`<li class="tw-${x.state}"><span>${phases[x.kind]}${x.n>1?` <small>×${x.n}</small>`:''}</span><small>${labels[x.state]}${x.state==='err'&&Number.isInteger(x.exit)?` · ${tr('код','exit')} ${x.exit}`:''}</small></li>`;
    const key=m.id+':work', earlier=rows.length>5?rows.slice(0,-4):[];
    const prominent=o=>o.state==='ask'&&m.live||o.state==='ok'&&['computer_preview','computer_publish'].includes(o.name);
    const agent=items=>items.length?agHtml({...m,agops:items}):'';
    const ops=m.agops||[], details=agent(ops.filter(x=>!prominent(x)))+runsHtml(m);
    return `<section class="task-card task-work" aria-label="${tr('Ход работы','Task activity')}"><div class="tw-head ${mood}"><strong role="status">${title}</strong>${time}${m.live?`<button type="button" data-task-stop="${i}">${tr('Остановить','Stop')}</button>`:''}</div>`+
      logHtml(m)+fsHtml(m)+
      (earlier.length?`<details data-key="${esc(key)}:prev"${OPEN.has(key+':prev')?' open':''}><summary>${tr('Предыдущие этапы','Earlier stages')} · ${earlier.length}</summary><ol>${earlier.map(line).join('')}</ol></details>`:'')+
      `<ol>${rows.slice(earlier.length).map(line).join('')}</ol>`+agent(ops.filter(prominent))+
      (details?`<details class="tw-tech" data-key="${esc(key)}"${OPEN.has(key)?' open':''}><summary>${tr('Технические подробности','Technical details')}</summary>${details}</details>`:'')+
      outsHtml(m)+slot(m,i,true)+'</section>';
  }
  function slot(m,i,inside=false){return eligible(m)?`<section class="${inside?'tw-results':'task-card'}" data-task-slot="${i}" aria-live="polite" hidden></section>`:'';}
  document.addEventListener('click',e=>{
    const b=e.target.closest?.('[data-task-stop]');if(!b)return;
    const c=cur(),m=c?.msgs[b.dataset.taskStop];
    if(m?.live&&liveMap.get(c.id)===m&&b.closest('.msg')?.dataset.id===m.id)stop(c.id);
  });
  return {mount,slot,active,work,groups};
})();
