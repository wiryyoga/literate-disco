/* Premier Agent Control: private text queue, explicit modes, cooperative steering. */
window.AgentControl=(()=>{
 'use strict';
 const en=document.documentElement.lang==='en',t=(a,b)=>en?b:a;
 const pane=document.createElement('div'),input=$('q');pane.className='actl';input.before(pane);
 const sessions=new Map(),modes={chat:t('Чат','Chat'),assistant:t('Помощник','Assistant'),agent:t('Агент','Agent')};
 const explain={chat:t('Без инструментов','No tools'),assistant:t('Ответ и доступный веб-поиск','Answers and available web search'),agent:t('По настройкам инструментов','Uses your tool settings')};
 const paths={stop:'M5 5h14v14H5z',runtime:'M12 8v4l3 2M4 12a8 8 0 1 1 8 8H8M2 16h6M2 12h3',list:'M3 5h2m3 0h12M3 12h2m3 0h12M3 19h2m3 0h12',pause:'M8 5v14M16 5v14',resume:'M7 4l12 8-12 8z',up:'M6 15l6-6 6 6',down:'M6 9l6 6 6-6',edit:'M4 20l4-1L20 7l-4-4L4 15zM13 6l4 4',remove:'M6 6l12 12M6 18L18 6',add:'M4 6h16M4 12h9M4 18h7m6-3v6m-3-3h6',note:'M5 5v7q0 3 4 3h10m-5-5 5 5-5 5',replace:'M4 6h6v12H4zM14 12h7m-3-3 3 3-3 3',mode:'M4 7h5m4 0h7M4 17h9m4 0h3M9 4v6m8 4v6'};
 const icon=k=>`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[k]||''}"/></svg>`;
 const button=(op,label,k,short='',attr='')=>`<button type="button" data-actl="${op}" aria-label="${esc(label)}" data-core-tip="${esc(label)}" ${attr}>${k?icon(k):''}${short?`<span>${esc(short)}</span>`:''}</button>`;
 let current,signature='',menu=false;
 function state(c){const key=c?.id||'';if(!sessions.has(key))sessions.set(key,{key,rev:'',items:[],loaded:!key,seq:0,open:true});return sessions.get(key);}
 const mode=c=>!c?state(null).mode||'agent':Object.hasOwn(modes,c.controlMode)?c.controlMode:'agent';
 const restricted=()=>!!(agUsable()||FS.h||PICK||PEND.length||MIC.on||!$('editNotice').hidden);
 function profile(c){const m=curModel();return JSON.stringify([m?.id,chatEffortUI.value(m),chatEffortUI.cost(m),mode(c),toolModes.request(),!!S.img,c.proj||'']);}
 async function post(path,body){const r=await fetch('/api/chat/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});if(!r.ok)throw new Error(String(r.status));return await r.json();}
 async function sync(s,change){
   if(!s.key||s.writing)return false;
   const seq=++s.seq;if(change)s.writing=true;
   try{
    const q=await post('queue',{op:'list',cid:s.key,rev:s.rev,...change});
    if(seq!==s.seq||!Array.isArray(q.items))return false;
    if(!change){s.rt=q.runtime;if(s.rt?.live){s.hold=true;s.edit=null;watch(s);}}
    if(s.edit&&change?.op==='edit'){s.hold=s.edit.hold;s.edit=null;}s.items=q.items;s.rev=q.rev;if(!s.items.length&&!s.edit&&!s.rt?.live)s.hold=false;s.loaded=true;s.retry=false;return true;
   }catch(e){
    if(change){toast(e.message==='409'?t('Очередь изменилась или заполнена. Проверь список.','Queue changed or full. Check the list.'):t('Не удалось сохранить. Повтори позже.','Could not save. Try again.'),'warn');s.retry=true;}
    return false;
   }finally{if(change)s.writing=false;if(seq===s.seq&&current===s)paint();if(change&&s.retry)sync(s);}
 }
 const profiles=[['quick',t('Быстрый','Quick'),5,15],['normal',t('Стандартный','Standard'),20,50],['deep',t('Глубокий','Deep'),60,120],['long',t('Автономный','Autonomous'),180,300]];
 const statuses={running:t('Выполняется в фоне','Running in background'),stopped:t('Остановлено','Stopped'),review:t('Проверь результат','Review needed'),limit:t('Лимит исчерпан','Limit reached'),done:t('Фоновая очередь завершена','Background queue complete'),interrupted:t('Прервано без повтора','Interrupted, not retried')};
 const delay=ms=>new Promise(r=>setTimeout(r,ms));
 const runFail=()=>toast(t('Не удалось подтвердить запуск. Проверь очередь, настройки модели и связь с сервером.','Launch not confirmed. Check queue, model settings and connection.'),'warn');
 function runLabel(s){
   const a=s.rt?.run;if(!a||s.closed===a.run&&!s.rt.live)return '';
   const left=Math.max(0,Math.ceil((a.until-Date.now())/60000));
   const lim=s.rt.live?' · ≤ '+left+t(' мин',' min'):'';
   return `<div class="rt-summary" role="status"><div><strong>${esc(statuses[a.state]||statuses.review)} · ${a.done}/${a.total}</strong><small>${esc(a.model||'')} · ${t('Вызовы','Calls')} ${a.used}/${a.max}${lim}</small></div>${s.rt.live?button('rt-stop',t('Остановить очередь','Stop run'),'stop',t('Стоп','Stop')):button('rt-hide',t('Скрыть итог','Dismiss'),'remove')}</div>`;
 }
 function watch(s){
   if(s.watching)return;s.watching=true;
   (async()=>{try{
    do{
     if(!document.hidden)await pull();
     await delay(document.hidden?6000:1550);
     if(!s.rt?.live)break;
     await sync(s);
    }while(s.rt?.live);
    await pull();
   }finally{s.watching=false;if(current===s)paint();}})().catch(()=>{});
 }
 async function setupRun(c,s){
   if(!c||s.panel||s.edit||s.writing||s.posting||s.rt?.live)return;
   if(!ready(c)||mode(c)!=='agent'||S.img||c.proj||s.items.some(x=>x.profile!==profile(c))||c.msgs.some(x=>x.files?.length||x.images?.length||x.pick))return toast(t('Нужен текстовый чат без вложений и проекта, с одной моделью и одинаковыми настройками агента. Освободи поле ввода.','Use a text chat without attachments or project. Match all Agent settings and clear the input.'));
   const prev=s.hold;s.hold=true;s.panel=true;menu=false;paint();
   const opts={cid:c.id,tail:c.msgs.at(-1)?.id,settings:profile(c),rev:s.rev,model:curModel().id};
   const same=()=>cur()===c&&s.rev===opts.rev&&ready(c)&&c.msgs.at(-1)?.id===opts.tail&&profile(c)===opts.settings;
   const dlg=document.createElement('dialog');dlg.className='rt-sheet';dlg.setAttribute('aria-labelledby','rt-title');
   let launched=false;
   try{
    for(let i=0;i<40&&pushing;i++)await delay(75);
    await push();if(!same())throw Error();
    const ask=profile=>post('runtime',{op:'quote',...opts,profile});
    const quote=await ask('quick');if(!same())throw Error();
    const qty=s.items.length;
    dlg.innerHTML=`<header><div><small>PREMIER · RUNTIME</small><h2 id="rt-title">${t('Запуск в фоне','Run in background')}</h2></div><button data-rt="cancel" aria-label="${t('Закрыть','Close')}">${icon('remove')}</button></header>
    <div class="rt-body"><div class="rt-line"><b>${esc(quote.model)}</b><span>${t('Очередь','Queue')} · ${qty}</span></div>
    <ol>${s.items.map(q=>`<li>${esc(q.text)}</li>`).join('')}</ol>
    <div class="rt-grid">${profiles.map(([k,name,min,n])=>`<button data-plan="${k}" aria-pressed="false"><strong>${name}</strong><small>${min} ${t('мин','min')} · ${n} ${t('вызовов','calls')}</small></button>`).join('')}</div>
    <label class="rt-line" for="rt-cap">${t('Лимит вызовов на всю очередь','Total call limit')}<input id="rt-cap" type="number" inputmode="numeric" min="${qty}" step="1" required></label>
    <input type="range" aria-label="${t('Лимит вызовов','Call limit')}" min="${qty}" step="1" id="rt-range"><div class="rt-cost" aria-live="polite"></div>
    <p>${t('Лимит общий, включая повторы. Вкладку можно закрыть. При сбое сервера повторного запуска не будет.','Shared limit including retries. You can close this tab. Server interruptions do not cause replays.')}</p>
    <p>${quote.cloud==='off'?t('Только текст, без облачных команд.','Text only, no cloud commands.'):t('Облако: ','Cloud: ')+(quote.cloud==='auto'?t('авто','auto'):t('включено','on'))+t('. Разрешаю запись файлов и команды в облаке без моего присутствия.','. I allow file changes and commands in the cloud while away.')}</p>
    <p>${t('Без веб-поиска и публикации. Действуют тарифные ограничения и настройки автосброса.','No web search or publishing tool. Plan limits and your automatic reset settings apply.')}</p></div>
    <footer><button data-rt="cancel">${t('Отмена','Cancel')}</button><button data-rt="start">${icon('resume')}${t('Запустить','Start run')}</button></footer>`;
    const one=sel=>dlg.querySelector(sel),range=one('#rt-range'),cap=one('#rt-cap'),start=one('[data-rt="start"]');let choice='quick',pending=false;
    const update=()=>{
     const n=cap.valueAsNumber,u=quote.unit;start.disabled=pending||!cap.validity.valid||!Number.isSafeInteger(n);
     if(!start.disabled)range.value=cap.value;
     const amount=u.kind==='nanoUSD'?'$'+(n*u.value/1e9).toFixed(9).replace(/0+$/,'').replace(/\.$/,''):Number((n*u.value).toFixed(8))+t(' ед. тарифа',' plan units');
     one('.rt-cost').textContent=start.disabled?t('Проверь лимит','Check limit'):t('Лимит по текущему тарифу: ','Current plan limit: ')+amount;
    };
    const pick=k=>{choice=k;dlg.querySelectorAll('[data-plan]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.plan===k));cap.max=range.max=profiles.find(p=>p[0]===k)[3];cap.value=Math.min(Number(cap.max),Math.max(qty,Number(cap.value)||5));update();};
    pick('quick');cap.oninput=update;range.oninput=()=>{cap.value=range.value;update();};
    document.body.append(dlg);dlg.showModal();
    await new Promise(resolve=>{
      dlg.onclose=resolve;dlg.oncancel=e=>{if(pending)e.preventDefault();};
      dlg.onclick=async e=>{const b=e.target.closest('button');if(!b||pending)return;
        if(b.dataset.plan)return pick(b.dataset.plan);if(b!==start)return dlg.close();
        if(start.disabled||!same()){dlg.close();return;}
        pending=true;start.disabled=true;const count=cap.valueAsNumber;
        try{
          const confirm=await ask(choice);
          if(!same()||JSON.stringify(quote.unit)!==JSON.stringify(confirm.unit)||quote.model!==confirm.model||quote.cloud!==confirm.cloud||confirm.max!==Number(cap.max)||confirm.count!==qty||confirm.version!==quote.version)throw Error();
          const result=await post('runtime',{op:'start',...opts,profile:choice,confirm,cap:count});
          launched=true;s.rt={live:true,run:result.run};watch(s);
        }catch{runFail();}finally{dlg.close();}
      };
    });
   }catch{runFail();}finally{dlg.remove();s.panel=false;if(!launched)s.hold=prev;await sync(s);if(current===s)paint();}
 }

 function paint(){
   const c=cur(),s=state(c),m=liveMap.get(s.key),busy=busyMap.has(s.key),a=m?.steer;
   if(current!==s){current=s;signature='';menu=false;if(s.key&&!s.writing)sync(s);}
   const active=busy&&a&&a.phase!=='closed',paused=active&&a.phase!=='running',n=s.items.length,v=mode(c),text=!!input.value.trim();
   let bar=button('mode',t('Режим следующего ответа','Next response mode')+' · '+explain[v],'mode',modes[v],`aria-expanded="${menu}"`);
   if(n)bar+=button('toggle',t('Очередь сообщений','Message queue'),'list',t('Очередь','Queue')+' · '+n,`aria-expanded="${s.open}"`);
   if(active)bar+=button(paused?'resume':'pause',paused?t('Возобновить','Resume'):t('Пауза перед следующим действием','Pause before next action'),paused?'resume':'pause',paused?t('Продолжить','Resume'):t('Пауза','Pause'));
   if(!busy&&n)bar+=button('next',t('Отправить первое сообщение','Send first message'),'resume',t('Далее','Next'));
   let rows='';
   if(n&&s.open)rows=s.items.map((x,i)=>`<div class="actl-item" data-row="${i}"><b>${i+1}</b><span>${esc(x.text)}</span>${button('up',t('Выше','Move up'),'up','',i?'':'disabled')}${button('down',t('Ниже','Move down'),'down','',i+1<n?'':'disabled')}${button('edit',t('Изменить','Edit'),'edit')}${button('remove',t('Убрать из очереди','Remove from queue'),'remove')}</div>`).join('');
   if(s.edit&&s.edit.rev!==s.rev){s.edit=null;s.hold=true;}
   let actions='';
   if(busy){
     actions=button('add',t('Поставить в очередь','Add to queue')+' · Ctrl + Enter','add',t('В очередь','Queue'),text?'':'disabled');
     if(active)actions+=button('note',t('Уточнить текущую задачу на следующем шаге','Clarify at the next step'),'note',t('Уточнить','Clarify'),text?'':'disabled');
     if(text)actions+=button('replace',t('Остановить и отправить','Stop and send'),'replace',t('Вместо','Replace'));
     else actions+='<small>Ctrl + Enter</small>';
   }
   if(!busy&&!s.edit&&v==='agent'&&!s.rt?.live&&!s.panel&&c&&!c.proj&&!S.img){
     if(text&&c.msgs.length)actions+=button('add',t('Добавить в очередь','Add to queue'),'add',t('В очередь','Queue'));
     if(n)actions+=button('rt',t('Запустить очередь в фоне','Run queue in background'),'runtime',t('В фоне','Background'));
   }
   if(s.edit){const i=s.items.findIndex(it=>it.id===s.edit.id);rows='';bar=`<div class="actl-actions" data-row="${i}">${button('save-edit',t('Сохранить','Save'),'edit',t('Сохранить','Save'))}${button('cancel-edit',t('Отмена','Cancel'),'remove',t('Отмена','Cancel'))}</div>`;actions='';}
   const different=!busy&&n&&s.items[0].profile!==profile(c);
   const notice=paused?(a.phase==='paused'?t('На паузе · до 5 мин. Лимиты времени действуют.','Paused · up to 5 min. Deadlines still apply.'):t('Пауза после текущего действия…','Pausing after current action…')):different?t('Настройки изменились. Нажми «Далее», чтобы выбрать отправку.','Settings changed. Click Next to review before sending.'):!busy&&n&&s.hold?t('Очередь приостановлена. Для отправки нажми «Далее».','Queue on hold. Click Next to send.'):'';
   const panel=menu?Object.entries(modes).map(([k,label])=>`<button type="button" data-actl="set-${k}" aria-pressed="${k===v}"><strong>${label}</strong><small>${explain[k]}</small></button>`).join(''):'';
   const summary=runLabel(s);
   if(s.rt?.live&&!busy){menu=false;rows='';actions='';bar='';}
   const html=s.rt?.live&&!busy?summary:summary+`<div class="actl-bar">${bar}</div>`+(notice?`<div class="actl-hint" role="status">${notice}</div>`:'')+(panel?`<div class="actl-menu">${panel}</div>`:rows?`<div class="actl-rows">${rows}</div>`:'')+(actions?`<div class="actl-actions">${actions}</div>`:'');
   if(signature===html)return;
   const top=pane.querySelector('.actl-rows')?.scrollTop||0;signature=html;pane.innerHTML=html;const list=pane.querySelector('.actl-rows');if(list)list.scrollTop=top;
 }
 function clear(c,original){if(c!==cur()||input.value!==original)return;input.value='';input.dispatchEvent(new Event('input',{bubbles:true}));}
 async function draft(op){
   const c=cur(),s=state(c),m=liveMap.get(s.key),original=input.value,text=original.trim();
   if(!c||(!m&&op!=='add')||!text||s.posting||s.edit||s.rt?.live||s.panel)return;
   if(restricted()&&op!=='note'||op==='note'&&(PEND.length||PICK||MIC.on))return toast(t('Только текст. Убери вложения, диктовку и локальные подключения.','Text only. Remove attachments, dictation or local connections.'));
   if(text.length>4000)return toast(t('Максимум 4000 символов','Maximum 4,000 characters'));
   s.posting=true;
   try{
     if(op==='add'){
       if(!s.loaded&&!await sync(s))return toast(t('Не удалось получить очередь','Queue unavailable'));
       if(s.items.length>=10)return toast(t('В очереди уже 10 сообщений','Queue already contains 10 messages'));
       if(c!==cur()||input.value!==original||restricted())return;
       s.open=true;menu=false;if(await sync(s,{op,text,profile:profile(c)}))clear(c,original);
     }else if(op==='note'){
       if(await command(m,op,{text,id:uid()+uid()}))clear(c,original);
     }else{
       const ok=await CoreUI.confirm({text:t('Остановить текущий ответ и отправить этот текст? Очередь останется на паузе.','Stop this response and send this text? The queue will stay on hold.'),ok:t('Заменить','Replace'),danger:true});
       if(!ok||cur()!==c||liveMap.get(s.key)!==m||input.value!==original)return;
       s.hold=true;await stop(s.key);
       for(let i=0;i<80&&busyMap.has(s.key);i++)await new Promise(r=>setTimeout(r,75));
       if(cur()===c&&input.value===original&&m.cancelled&&!busyMap.has(s.key)&&!restricted())send(original,null,true);
       else toast(t('Проверь остановку. Текст оставлен в черновике.','Check stop status. Text kept as draft.'));
     }
   }finally{s.posting=false;}
 }
 async function command(m,op,extra={}){if(!m?.taskId)return false;
   try{const r=await post('control',{op,mid:m.id,taskId:m.taskId,...extra});return r.accepted;}
   catch{toast(t('Действие не подтверждено. Проверь состояние ответа.','Not confirmed. Check response status.'),'warn');return false;}
 }
 function ready(c){return c===cur()&&!busyMap.has(c.id)&&!pendingOf(c)&&!restricted()&&!input.value.trim()&&curModel()&&!document.hidden&&navigator.onLine!==false;}
 async function next(c,auto){
   const s=state(c);if(!c||s.rt?.live||s.panel||s.edit||s.dispatch||s.writing||s.posting||!s.items.length||auto&&s.hold)return;
   if(!ready(c)){if(!auto)toast(t('Освободи поле ввода и отключи локальные подключения.','Clear the composer and disconnect local tools.'));return;}
   const q=s.items[0],rev=s.rev;if(c.msgs.some(x=>x.id===q.id)){toast(t('Проверь последнее сообщение. Отправка не подтверждена.','Check the previous message. Send was not confirmed.'));return;}
   if(q.profile!==profile(c)){
     if(auto){paint();return;}
     const pf=profile(c),chosen=curModel().name+' · '+modes[mode(c)];const ok=await CoreUI.confirm({text:t('Настройки изменились. Отправить с текущей моделью, ценой и режимом?','Settings changed. Use current model, price and mode?')+'\n'+chosen,ok:t('Отправить','Send')});
     if(!ok||!ready(c)||profile(c)!==pf||s.rev!==rev||s.writing||s.posting||s.dispatch)return;
   }
   s.hold=false;s.dispatch=q.id;
   try{send(q.text,{cid:c.id,id:q.id,rev,auto:!!auto});}finally{if(!busyMap.has(c.id))s.dispatch=null;}
 }
 async function finish(c,m){
   const s=state(c);s.dispatch=null;if(m.steer)m.steer.phase='closed';
   // A late clarification should never be silently treated as applied. Do not advance the queue.
   if(m.holdQueue||m.steer?.notes?.some(n=>n.state!=='sent')||m.steer?.expired||m.err||m.cancelled||m.more||m.validation&&m.validation.status!=='passed'){
     if(s.items.length||s.posting||s.writing||m.holdQueue)s.hold=true;if(current===s)paint();
   }
   if(!s.items.length&&!s.writing&&!s.posting&&!m.queued)return;
   for(let i=0;i<50&&(s.writing||s.posting);i++)await new Promise(r=>setTimeout(r,60));
   if(!await sync(s)||s.hold||m.err||m.cancelled||m.pendingGen||m.more||m.diag?.taskStatus!=='completed'||c.msgs.at(-1)!==m)return;
   if(s.items.length&&ready(c)){
     const rev=s.rev;
     setTimeout(()=>{if(c.msgs.at(-1)===m&&rev===s.rev&&!s.edit&&!menu&&!document.querySelector('.core-capsule'))next(c,true);},550);
   }
 }
 function event(m,o){
   const a=m.steer||{rev:-1,notes:[]};if(!Number.isInteger(o.rev)||o.rev<=a.rev)return;
   a.rev=o.rev;a.phase=o.phase;if(o.note)a.notes.push(o.note);
   for(const n of a.notes){if(o.sent?.includes(n.id))n.state='sent';if(o.unused?.includes(n.id))n.state='unused';}
   if(o.expired)a.expired=true;m.steer=a;
 }
 function notes(m){const a=m.steer;if(!a)return '';
   const list=Array.isArray(a.notes)?a.notes:[];
   return list.map((n,i)=>{
     const waiting=n.state==='waiting'&&m.live,unused=!waiting&&n.state!=='sent';
     const label=waiting?t('На следующий шаг','Next step'):unused?t('Не передано','Not sent'):t('В контексте','In context');
     return `<div class="actl-note">${icon('note')}<div><b>${label}</b> ${esc(n.text)}</div>${unused?button('copy-note',t('В черновик','To draft'),'edit','',`data-note="${i}"`):''}</div>`;
   }).join('')+(a.expired?`<div class="actl-note">${t('Лимит паузы истёк.','Pause time expired.')}</div>`:'');
 }
 document.addEventListener('click',async e=>{
   const b=e.target.closest('[data-actl]');if(!b){if(menu){menu=false;paint();}return;}
   const op=b.dataset.actl,c=cur(),s=state(c),m=liveMap.get(s.key);
   if(op==='rt')return setupRun(c,s);
   if(op==='rt-stop'){
    try{await post('runtime',{cid:s.key,op:'stop',run:s.rt.run.run});}catch{toast(t('Проверь состояние очереди','Check run status'));}return sync(s);
   }
   if(op==='rt-hide'){s.closed=s.rt.run.run;paint();return;}
   if(op==='mode')menu=!menu;
   else if(op==='toggle'){menu=false;s.open=!s.open;}
   else if(op.startsWith('set-')){const v=op.slice(4);if(Object.hasOwn(modes,v)){if(c)c.controlMode=v;else s.mode=v;menu=false;if(c)save();}}
   else if(op==='copy-note'){const x=c?.msgs.find(x=>x.id===b.closest('.msg')?.dataset.id)?.steer?.notes?.[Number(b.dataset.note)];if(x){if(s.edit||!$('editNotice').hidden)return toast(t('Заверши редактирование','Finish editing first'));input.value+=(input.value?'\n':'')+x.text;input.dispatchEvent(new Event('input',{bubbles:true}));input.focus();}}
   else if(['add','note','replace'].includes(op))return draft(op);
   else if(op==='pause'||op==='resume')return command(m,op);
   else if(op==='next')return next(c,false);
   else{
     const item=s.items[Number(b.closest('[data-row]')?.dataset.row)],rev=s.rev;if(!item)return;
     let text;
     if(op==='edit'){
       if(input.value||restricted())return toast(t('Сначала освободи черновик','Clear the draft first'));
       input.value=item.text;input.dispatchEvent(new Event('input',{bubbles:true}));input.focus();
       s.edit={id:item.id,rev,hold:s.hold};s.hold=true;paint();return;
     }
     if(op==='cancel-edit'){s.hold=s.edit?.hold;s.edit=null;clear(c,input.value);paint();return;}
     if(op==='save-edit'){text=input.value.trim();if(!text||text.length>4000)return toast(t('От 1 до 4000 символов','1–4,000 characters'));}
     if(op==='remove'){const ok=await CoreUI.confirm({text:t('Убрать сообщение из очереди?','Remove queued message?'),ok:t('Убрать','Remove'),danger:true});if(!ok||cur()!==c||s.rev!==rev)return;}
     const original=input.value;
     if(await sync(s,{op:op==='save-edit'?'edit':op,id:item.id,text})&&op==='save-edit'){clear(c,original);}
   }
   paint();
 });
 pane.addEventListener('mousedown',e=>{if(e.target.closest('button'))e.preventDefault();});
 input.addEventListener('keydown',e=>{
   if(e.key==='Escape'&&menu){menu=false;paint();return;}
   if(e.key!=='Enter'||e.isComposing||e.shiftKey||e.keyCode===229)return;
   if(current?.edit){e.preventDefault();e.stopImmediatePropagation();if(!e.repeat)pane.querySelector('[data-actl="save-edit"]')?.click();return;}
   if(current?.rt?.live){e.preventDefault();e.stopImmediatePropagation();return toast(t('Сначала останови фоновую очередь','Stop the background queue first'));}
   if(!busyMap.has(S.cur)&&!(cur()&&cur().msgs.length&&mode(cur())==='agent'&&(e.ctrlKey||e.metaKey)))return;
   e.preventDefault();e.stopImmediatePropagation();if(e.repeat)return;
   if(e.ctrlKey||e.metaKey)draft('add');else if(input.value.trim())toast(t('Выбери «Уточнить» или «В очередь» · Ctrl + Enter','Choose Clarify or Queue · Ctrl + Enter'));
 },true);
 document.addEventListener('click',e=>{
   if(current?.rt?.live && e.target.closest('[data-edit],[data-redo],[data-more]')){
     e.preventDefault();e.stopImmediatePropagation();toast(t('Сначала останови фоновую очередь','Stop the background queue first'));
   }
 },true);
 window.addEventListener('focus',()=>{if(current?.key&&!current.writing)sync(current);});
 return {paint,mode,event,notes,finish,init(c){c.controlMode=state(null).mode||'agent';delete state(null).mode;},editing:()=>!!(current?.edit||current?.rt?.live||current?.panel),accepted(c){const s=state(c);if(s.key)sync(s);}};
})();
