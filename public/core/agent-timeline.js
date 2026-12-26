// The transcript stays plain text. Only offsets and operation references go into the timeline.
window.AgentTimeline=(()=>{
  'use strict';
  const en=document.documentElement.lang==='en', t=(a,b)=>en?b:a;
  const keyOK=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
  const statuses=new Map(Object.entries({running:t('В процессе','Running'),completed:t('Выполнено','Completed'),failed:t('Ошибка','Failed'),launched:t('Запущено в фоне','Background launch'),cancelled:t('Отменено','Cancelled'),skipped:t('Пропущено','Skipped'),unknown:t('Нет подтверждения','Unconfirmed'),ask:t('Нужно разрешение','Approval needed')}));
  const names=new Map(Object.entries({computer_run:t('Команда терминала','Terminal command'),computer_read:t('Чтение файла','Read file'),computer_list:t('Просмотр папки','List folder'),computer_write:t('Запись файла','Write file'),computer_edit:t('Правка файла','Edit file'),computer_mkdir:t('Создание папки','Create folder'),computer_delete:t('Удаление','Delete'),computer_move:t('Перемещение','Move'),computer_preview:t('Предпросмотр','Preview'),computer_publish:t('Публикация','Publication'),run_python:'Python',web_search:t('Поиск в интернете','Web search'),fetch_page:t('Чтение страницы','Read page'),view_page:t('Снимок страницы','View page'),project_check:t('Проверка сайта','Site check'),verify_files:t('Ссылки на файлы','File links'),check_html:t('Проверка в браузере','Browser check'),generate_image:t('Создание изображения','Image generation'),download_asset:t('Загрузка материала','Fetch asset'),remember:t('Сохранение в память','Save memory'),forget:t('Удаление из памяти','Remove memory'),folder_list:t('Просмотр папки','Browse folder'),folder_search:t('Поиск в папке','Search folder'),folder_read:t('Чтение файла','Read file'),folder_write:t('Запись файла','Write file'),folder_edit:t('Правка файла','Edit file')}));
  const namesB=new Map(Object.entries({open:t('Открытие сайта','Open site'),click:t('Нажатие','Click'),type:t('Ввод','Input'),scroll:t('Прокрутка','Scroll'),find:t('Поиск на странице','Find on page'),wait:t('Ожидание элемента','Wait for element'),screenshot:t('Снимок','Screenshot'),extract:t('Извлечение данных','Extract data'),new_tab:t('Новая вкладка','New tab'),switch_tab:t('Смена вкладки','Switch tab'),close_tab:t('Закрытие вкладки','Close tab'),tabs:t('Список вкладок','List tabs'),hover:t('Наведение','Hover'),reload:t('Обновление','Reload'),forward:t('Вперёд','Forward'),back:t('Назад','Back')}));
  const label=x=>names.get(x.tool)||(x.tool.startsWith('browser_')?t('Браузер','Browser')+' · '+(namesB.get(x.tool.slice(8))||'Premier'):x.tool);
  const elapsed=n=>{const s=Math.max(0,Math.floor(n/1000));return [s>=3600?Math.floor(s/3600):null,Math.floor(s/60)%60,s%60].filter(x=>x!=null).map(x=>String(x).padStart(2,'0')).join(':');};
  const duration=n=>n<1000?n+t(' мс',' ms'):n<60000?(n/1000).toFixed(1).replace('.',en?'.':',')+t(' с',' s'):elapsed(n);
  const good=x=>x&&Number.isInteger(x.seq)&&x.seq!==0&&typeof x.tool==='string'&&/^[a-z_0-9]{1,48}$/.test(x.tool)&&Number.isSafeInteger(x.at)&&x.at>=0&&statuses.has(x.status);
  function event(m,o){
    const list=m.timeline||=[];let row=list.find(r=>r.seq===o.seq);
    if(o.tool){if(!row&&list.length<2400){row={seq:o.seq,tool:o.tool,at:m.t.length,status:'running'};if(good(row))list.push(row);}return;}
    if(!row)return;
    if(row.tool==='project_check'&&reviewOK(o.review))row.review=o.review;
    if(row.tool==='verify_files'&&fileOK(o.files))row.files=o.files;
    if(o.frame){if(keyOK(o.frame.id)&&(row.frames||=[]).length<2&&!row.frames.some(f=>f.id===o.frame.id))row.frames.push(o.frame);return;}
    if(statuses.has(o.status)){
      row.status=o.status;
      if(Number.isSafeInteger(o.exitCode))row.exit=o.exitCode;
      if(Number.isSafeInteger(o.durationMs)&&o.durationMs>=0)row.ms=o.durationMs;
      if(o.reason==='timeout')row.timeout=true;
    }
  }
  function link(m,o){
    if(o.reset){for(const row of m.timeline)row.at=0;return;}
    const r=m.timeline.at(-1);if(!r)return;
    if(o.ag)r.ag=o.ag.cid;
    if(o.fs)r.fs=o.fs.cid;
    if(o.run)r.run=m.runs?.length||0;
  }
  const hide=value=>String(value??'').slice(0,16000)
    .replace(/\b(?:https?:\/\/)[^\s<>]+/gi,v=>{try{return new URL(v).origin;}catch{return '[URL]';}})
    .replace(/\b(?:Bearer|Basic)\s+\S+|(?:authorization|cookie|password|secret|api[_-]?key|token|passwd|пароль)\b[\s:='"-]+[^\n]*/gi,'•••')
    .replace(/\b(?:sk-|ghp_|github_pat_|xox[baprs]-)[\w-]{8,}/g,'•••');
  function safe(o){const args={};for(const [k,v] of Object.entries(o.args||{}))args[k]=typeof v==='string'?hide(v):v;return {...o,args,out:o.out==null?undefined:hide(o.out)};}
  function resolve(m,r){
    const ag=r.ag?m.agops?.find(o=>o.id===r.ag):null,fs=r.fs?m.fsops?.find(o=>o.id===r.fs):null,py=Number.isInteger(r.run)?m.runs?.[r.run]:null;
    const ask=m.live&&r.status==='running'&&(ag?.state==='ask'||fs?.state==='ask');
    const state=ask?'ask':!m.live&&r.status==='running'?(m.cancelled?'cancelled':'unknown'):r.status;
    return {...r,state,ag,fs,py};
  }
  const reasons=new Map(Object.entries({
    overflow:t('Выходит за экран','Horizontal overflow'),runtime:t('Ошибки JS или консоли','JS or console errors'),
    blank:t('Нет содержимого','Empty page'),image:t('Не загрузилось изображение','Broken image'),
    resource:t('Нет локального ресурса','Missing local asset'),offline:t('Зависимость недоступна без сети','Dependency unavailable offline'),
    target:t('Не найден единственный видимый элемент','No unique visible control'),already:t('Результат был виден до нажатия','Already visible before click'),transition:t('После нажатия элемент не появился','No visible transition')
  }));
  const num=(n,max)=>Number.isSafeInteger(n)&&n>=0&&n<=max;
  const fileOK=f=>f&&num(f.count,1000000)&&f.count>0&&num(f.bad,f.count);
  const reviewOK=r=>r&&typeof r.auto==='boolean'&&Array.isArray(r.rows)&&r.rows.length===2&&r.rows.every((v,i)=>v&&v.width===[1280,390][i]&&num(v.errors,999)&&num(v.overflow,100000)&&num(v.requested,4)&&num(v.done,v.requested)&&Array.isArray(v.issues)&&v.issues.length<=10&&v.issues.every(k=>reasons.has(k)));
  function report(x){
    const f=x.files;
    if(x.tool==='verify_files'&&fileOK(f))return `<div class="atl-files">${t('Доступны по ссылке','Available via link')}: <strong>${f.count-f.bad} / ${f.count}</strong>${f.bad?' · '+t('Не подтверждено','Unconfirmed')+': '+f.bad:''}</div>`;
    const r=x.review;if(x.tool!=='project_check'||!reviewOK(r))return '';
    const title=r.auto?t('Автопроверка','Automatic check'):t('Проверка по запросу модели','Model-requested check');
    const rows=r.rows.map((v,i)=>{
      const issue=v.issues.length||v.done!==v.requested;
      const ok=!issue&&x.state==='completed';
      const state=ok?'pass':issue?'issue':'unknown';
      const desc=v.requested?t('Переходы','Transitions')+`: ${v.done} / ${v.requested}`:t('Только загрузка · без нажатий','Load only · no clicks');
      const why=v.issues.map(k=>reasons.get(k)+(k==='overflow'?` +${v.overflow} px`:k==='runtime'?`: ${v.errors}`:''));
      const a=v.fault;
      const fault=a&&typeof a.file==='string'&&/^[\w./-]{1,160}$/.test(a.file)&&num(a.line,9999999)&&num(a.column,9999999)?`<code>${esc(a.file)}:${a.line}:${a.column}</code>`:'';
      const label=i?t('Телефон','Mobile'):t('Компьютер','Desktop');
      return `<div class="atl-screen atl-screen-${state}"><div><span>${icon(i?'M5 1h6q1 0 1 1v12q0 1-1 1H5q-1 0-1-1V2q0-1 1-1 M7 12.5h2':'M1 2h14v9H1zM8 11v3M5 14h6')}${label}</span><b>${v.width} px</b></div><strong>${ok?t('Пройдено','Passed'):issue?t('Есть замечания','Issues detected'):t('Нет подтверждения','Unconfirmed')}</strong><span>${esc(desc)}</span>${why.length?`<span>${esc(why.join(' · '))}</span>`:''}${fault}</div>`;
    }).join('');
    return `<div class="atl-report"><div class="atl-meta">Chromium · ${title}</div><div class="atl-screens">${rows}</div></div>`;
  }
  function technical(m,x){
    let html='';
    if(x.fs){
      const f=x.fs, diff=f.diff;
      const visible=x.state==='ask'||!Array.isArray(diff?.rows)?f:{...f,diff:{...diff,rows:diff.rows.map(([a,b])=>[a,hide(b)])}};
      html+=fsHtml({...m,fsops:[visible]});
    }
    if(x.ag&&(!x.py||x.state==='ask')){
      const raw=x.state==='ask'||['computer_preview','computer_publish'].includes(x.tool);
      html+=agHtml({...m,agops:[raw?x.ag:safe(x.ag)]});
    }
    if(x.py)html+=runsHtml({...m,id:m.id+':py'+x.seq,runs:[{...x.py,code:hide(x.py.code),out:hide(x.py.out),err:hide(x.py.err)}]});
    return html;
  }
  const icon=(s)=>`<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${s}"/></svg>`;
  const star='<svg aria-hidden="true" viewBox="0 0 32 32"><path fill="currentColor" d="M16 1Q18 14 31 16Q18 18 16 31Q14 18 1 16Q14 14 16 1"/></svg>';
  function summary(rows){
    const counts=new Map();for(const x of rows){const k=x.tool==='computer_run'?t('Команды','Commands'):x.tool==='run_python'?'Python':/^(browser_|view_page|check_html|project_check)/.test(x.tool)?t('Браузер','Browser'):/^(folder_|computer_|verify_files)/.test(x.tool)?t('Файлы','Files'):/^(web_search|fetch_page)/.test(x.tool)?t('Интернет','Web'):t('Действия','Actions');counts.set(k,(counts.get(k)||0)+1);}
    if(rows.length===1){
      const x=rows[0];
      if(x.tool==='project_check'&&reviewOK(x.review))return x.review.rows[0].requested?t('Проверка переходов','Interaction check'):t('Проверка загрузки','Load check');
      if(x.tool==='verify_files'&&fileOK(x.files))return label(x)+` · ${x.files.count-x.files.bad}/${x.files.count}`;
      return label(x);
    }
    return [...counts].map(([key,v])=>key+' × '+v).join(' · ');
  }
  const missing=new Set();
  function frame(f){
    if(!keyOK(f?.id)||missing.has(f.id)||!(f.until>Date.now()))return '';
    const txt=f.kind==='desktop'?t('Компьютер','Desktop'):f.kind==='phone'?t('Телефон','Mobile'):t('Снимок страницы','Page capture');
    return `<button type="button" class="atl-shot" data-frame="${f.id}" aria-label="${txt}" data-core-tip="${txt}"><img alt="${txt}" loading="lazy" src="/api/chat/frame?id=${f.id}"></button>`;
  }
  function group(m,rows){
    const k=m.id+':tl:'+rows[0].seq,fly=rows.some(x=>x.state==='running'||x.state==='ask');
    const problems=rows.filter(x=>!['running','ask','completed','launched'].includes(x.state));
    const highlight=problems.find(x=>x.state==='failed')||problems[0]||rows.find(x=>x.state==='launched');
    const frames=rows.flatMap(x=>Array.isArray(x.frames)?x.frames.map(frame).filter(Boolean):[]);
    const parts=rows.map(x=>{
      const time=Number.isFinite(x.ms)?duration(x.ms):'';
      const info=[x.timeout?t('Время вышло','Timed out'):statuses.get(x.state),Number.isSafeInteger(x.exit)?'exit '+x.exit:'',time].filter(Boolean).join(' · ');
      const inner=x.state==='ask'?'':report(x)+technical(m,x);
      return `<li class="atl-${x.state}"><div class="atl-head"><i></i><span>${esc(label(x))}</span><small>${esc(info)}</small></div>${inner}</li>`;
    }).join('');
    const passed=!highlight&&!fly&&rows.some(x=>x.tool==='project_check'&&reviewOK(x.review)&&x.review.rows.every(v=>!v.issues.length&&v.done===v.requested));
    const badge=passed?`<span class="atl-flag atl-pass">${t('Пройдено','Passed')}</span>`:highlight?`<span class="atl-flag atl-badge-${highlight.state}">${esc(statuses.get(highlight.state))}${problems.length>1?' +'+(problems.length-1):''}</span>`:'';
    const preview=frames.length?`<div class="atl-images">${frames.slice(-2).join('')}</div>`:'';
    const important=rows.filter(x=>x.state==='ask').map(x=>technical(m,x)).join('');
    return `<section class="atl-group${fly?' atl-busy':''}"><details class="atl-detail" data-key="${esc(k)}"${OPEN.has(k)?' open':''}><summary>${icon('M6 3l5 5-5 5')}<span>${esc(summary(rows))}</span>${badge}</summary><ol>${parts}</ol>${frames.length>2?`<div class="atl-extra">${frames.slice(0,-2).join('')}</div>`:''}</details>${preview}</section>${important?`<div class="atl-approval">${important}</div>`:''}`;
  }
  function live(m,i,last){
    if(!m.live)return '';
    let title=t('Готовлю ответ','Preparing response');
    const step=m.stepOn?m.steps?.at(-1)?.s:'';
    if(last.state==='running')title=label(last);
    if(last.state==='ask'||step==='bask')title=t('Жду подтверждения','Waiting for approval');
    else if(step==='bwait')title=t('Браузером управляете вы','You control the browser');
    else if(step==='waiting')title=t('Ожидание модели','Waiting for model');
    else if(step==='fix')title=t('Исправляю замечания','Applying fixes');
    return `<div class="atl-live">${star}<span role="status">${esc(title)}</span><time data-atl-time="${Number(m.sentAt)||0}">${elapsed(Date.now()-(Number(m.sentAt)||Date.now()))}</time><button type="button" data-task-stop="${i}" data-core-tip="${t('Остановить','Stop')}" aria-label="${t('Остановить','Stop')}">${icon('M4 4h8v8H4z')}</button></div>`;
  }
  const tails=new WeakMap();
  function layout(m,i){
    if(!Array.isArray(m.timeline)||!m.timeline.length||!m.timeline.every(good))return null;
    const src=m.live&&SHOWN.has(m)?m.t.slice(0,SHOWN.get(m)):m.t;
    const blocks=[],fences=[...src.matchAll(/```[\w-]*[^\n]*\n[\s\S]*?(```|$)/g)];
    let at=0;
    for(const row of m.timeline){
      let end=Math.min(src.length,Math.max(at,row.at));
      const f=fences.find(f=>end>f.index&&end<f.index+f[0].length);
      if(f)end=f.index+f[0].length;
      if(!blocks.length||src.slice(at,end).trim())blocks.push({end,rows:[]});
      blocks.at(-1).rows.push(resolve(m,row));at=end;
    }
    const flow={src,k:0,total:fences.length?getArts(src).filter(v=>!v.pack).length:0};let html='',pos=0;
    for(const g of blocks){
      const text=stripLog(src.slice(pos,g.end));
      if(text)html+=`<div class="md atl-text">${mdFlow(text,m.id,m.sources,flow)}</div>`;
      html+=group(m,g.rows);pos=g.end;
    }
    tails.set(m,{pos,k:flow.k,packed:!!flow.packed});
    const tail=mdFlow(stripLog(src.slice(pos)),m.id,m.sources,flow);
    return {html,tail,foot:live(m,i,blocks.at(-1).rows.at(-1))};
  }
  function paint(m,el,src){const v=tails.get(m);if(!v)return;
    const text=src.slice(v.pos);el.innerHTML=mdFlow(text,m.id,m.sources,{...v,src})+(text?'<span class="cursor"></span>':'');}
  let tick;
  function sync(col){clearInterval(tick);const time=col.querySelector('[data-atl-time]');if(!time)return;
    tick=setInterval(()=>{if(!time.isConnected){clearInterval(tick);return;}if(!document.hidden)time.textContent=elapsed(Date.now()-Number(time.dataset.atlTime));},1000);}
  document.addEventListener('error',e=>{const b=e.target.closest?.('.atl-shot');if(b){if(missing.size>=250)missing.clear();missing.add(b.dataset.frame);const wrap=b.parentElement;b.remove();if(wrap&&!wrap.childElementCount)wrap.remove();}},true);
  document.addEventListener('click',e=>{const b=e.target.closest?.('.atl-shot');if(b&&typeof premierZoom==='function'){const img=b.querySelector('img');if(img.naturalWidth)premierZoom(img);}});
  return {layout,paint,sync,event,link};
})();
