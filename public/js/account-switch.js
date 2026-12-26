(() => {
  'use strict';
  const btn=document.getElementById('profilesBtn');
  if(!btn || !window.ME?.id) return;
  const en=document.documentElement.lang==='en';
  const T=(ru,eng)=>en?eng:ru;
  const title=T('Аккаунты','Accounts'), add=T('Добавить аккаунт','Add account'), cancel=T('Отмена','Cancel');
  const paths={swap:'m7 10 5-5 5 5 M7 14l5 5 5-5',plus:'M12 5v14M5 12h14',close:'m6 6 12 12M6 18 18 6',check:'M4 12l5 5L20 6',out:'M10 4H5v16h5m-1-8h12m-5-5 5 5-5 5',arrow:'m9 6 6 6-6 6',back:'m15 6-6 6 6 6',all:'M6 4H3v16h3m5-14H8v12h3m1-6h9m-4-4 4 4-4 4'};
  function icon(key){return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[key]}"/></svg>`;}
  function tag(parent,kind,cls,text){ const node=document.createElement(kind);node.className=cls;if(text!=null)node.textContent=text;parent.append(node);return node; }
  function action(parent,cls,label,run,symbol){
    const b=tag(parent,'button',cls);b.type='button';b.setAttribute('aria-label',label);
    if(symbol) b.innerHTML=icon(symbol);
    b.onclick=()=>{if(!busy)run();};return b;
  }
  btn.hidden=false;btn.innerHTML=icon('swap');btn.setAttribute('aria-label',title);btn.dataset.coreTip=title;
  const dialog=tag(document.body,'dialog','profile-sheet');dialog.id='profiles';dialog.setAttribute('aria-labelledby','profilesHeading');
  const top=tag(dialog,'header','pf-top');
  const heading=tag(top,'h2','',title);heading.id='profilesHeading';
  const count=tag(top,'span','pf-count');
  const close=action(top,'pf-icon',T('Закрыть','Close'),()=>dialog.close(),'close');
  const body=tag(dialog,'div','pf-body'),note=tag(dialog,'p','pf-note');note.setAttribute('role','status');
  let state=null,busy=false,seq=0,initial='';
  const endpoint='/api/auth/accounts';
  const err=T('Не удалось обновить список. Попробуйте ещё раз.','Could not update the list. Try again.');
  const current=()=>state.accounts.find(a=>a.current);
  const status=(text,bad=false)=>{note.textContent=text;note.classList.toggle('pf-bad',bad);};
  const lock=v=>{busy=v;dialog.setAttribute('aria-busy',String(v));body.inert=v;close.disabled=v;};
  function reset(text){heading.textContent=text;body.replaceChildren();status('');body.scrollTop=0;}
  function line(cls,text,key,fn){const item=action(body,'pf-command '+cls,text,fn,key);tag(item,'span','',text);return item;}
  function row(a,plain=false){
    const r=tag(body,'div','pf-row'+(a.current?' selected':''));
    const main=plain||a.current?tag(r,'div','pf-main'):action(r,'pf-main',T('Переключиться на ','Switch to ')+a.login,()=>post('switch',a));
    main.dataset.profile=a.id;
    const avatar=tag(main,'span','pf-avatar',Array.from(a.name||a.login)[0]?.toUpperCase()||'?');
    avatar.setAttribute('aria-hidden','true');
    const who=tag(main,'span','pf-label');tag(who,'b','',a.name);tag(who,'small','',`@${a.login}`);
    if(!plain){
      const mark=tag(main,'span','pf-mark');mark.innerHTML=icon(a.current?'check':'arrow');
      if(a.current)main.setAttribute('aria-current','true');
      action(r,'pf-icon pf-remove',T('Выйти из ','Sign out of ')+a.login,()=>confirmExit(a),'out');
    }
  }
  function render(){
    reset(title);const n=state.accounts.length;count.textContent=`${n} / ${state.limit}`;
    state.accounts.forEach(a=>row(a));
    if(n<state.limit){
      const b=line('pf-add',add,'plus',choose);
      if(!state.google && !state.github){b.disabled=true;status(T('Вход через Google и GitHub пока не настроен.','Google and GitHub sign-in are not configured.'));}
      else status(T('Переключение действует во всех вкладках этого браузера.','Switching applies to all tabs in this browser.'));
    }else status(T('Заняты все четыре места. Выйдите из одного аккаунта, чтобы добавить другой.','All four slots are in use. Sign out of one account to add another.'));
    if(n>1)line('pf-all',T('Выйти из всех аккаунтов','Sign out of all accounts'),'all',()=>confirmExit(null));
    if(initial){status(initial,true);initial='';}
  }
  function choose(){
    reset(add);
    for(const provider of ['google','github']) if(state[provider]){
      const name=provider==='google'?'Google':'GitHub';
      const b=line('pf-via',T('Продолжить через ','Continue with ')+name,'arrow',()=>post('add',null,provider));b.dataset.provider=provider;
    }
    line('pf-cancel',T('Назад','Back'),'back',render);
    status(T('Добавляйте только свои аккаунты. Любой, кто пользуется этим профилем браузера, сможет переключаться между ними.','Only add your own accounts. Anyone using this browser profile can switch between them.'));
    body.querySelector('button')?.focus();
  }
  function confirmExit(a){
    reset(a?T('Выйти из аккаунта?','Sign out?'):T('Выйти из всех?','Sign out of all?'));
    if(a)row(a,true);
    tag(body,'p','pf-info',T('Только в этом браузере. Чаты и сам аккаунт не удалятся.','Only in this browser. Your chats and account will not be deleted.'));
    if(a?.current && state.accounts.length>1)status(T('Откроется аккаунт @','You will switch to @')+state.accounts.find(x=>!x.current).login+'.');
    line('pf-confirm',a?T('Выйти','Sign out'):T('Выйти из всех','Sign out of all'),'out',()=>post(a?'remove':'all',a));
    line('pf-cancel',cancel,'back',render).focus();
  }
  async function flush(){
    if(anyBusy() || PEND.some(x=>x.loading) || MIC.on || MIC.stopping)throw new Error('busy');
    if(!composerDrafts.saveDraft())throw new Error('draft');
    persistLocal();
    const until=Date.now()+4500;
    while(pushing && Date.now()<until)await new Promise(done=>setTimeout(done,80));
    if(pushing) throw new Error('busy');
    // A failed background push normally retries later. Do not navigate away before that retry.
    let timer;
    try {
      const ok=await Promise.race([push(true),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('sync')),5000);})]);
      if(ok===false || pushing || Object.keys(SYNC.held||{}).length)throw new Error('sync');
    }finally{clearTimeout(timer);}
    if(anyBusy() || MIC.on || MIC.stopping)throw new Error('busy');
  }
  async function post(action,a,provider,discard=false){
    lock(true);status(T('Секунду…','One moment…'));
    try{
      if(!discard && (action!=='remove'||a?.current))await flush();
      const r=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,id:a?.id,provider}),signal:AbortSignal.timeout(12000)});
      if(r.status===401){location.replace('/login');return;}
      if(!r.ok){lock(false);return open(false,err);}
      const result=await r.json();
      if(action==='add'){location.assign(result.location);return;}
      if(result.active===window.ME.id){lock(false);return open();}
      window.dispatchEvent(new Event('premier-profiles-changed'));
      location.replace(result.signedOut?'/login':'/chat');
    }catch(e){
      lock(false);
      const messages={
        draft:T('Черновик не сохранился. Скопируйте текст и уберите вложения.','Draft not saved. Copy your text and remove attachments.'),
        busy:T('Дождитесь окончания ответа, диктовки, загрузки и синхронизации.','Wait for generation, dictation, uploads and sync to finish.'),
        sync:T('Изменения ещё не синхронизированы. Проверьте соединение и повторите попытку.','Changes have not synced yet. Check your connection and try again.')
      };
      status(messages[e.message]||err,true);
      if((action==='all'||(action==='remove'&&a?.current)) && messages[e.message] && !body.querySelector('.pf-force')){
        line('pf-force pf-confirm',T('Выйти без сохранения','Sign out without saving'),'out',()=>post(action,a,null,true));
      }
    }
  }
  async function open(exit=false,message=''){
    if(busy)return;
    const n=++seq;initial=message;reset(title);count.textContent='';status(T('Загружаю…','Loading…'));
    if(!dialog.open)dialog.showModal();
    btn.setAttribute('aria-expanded','true');
    try{
      const r=await fetch(endpoint,{cache:'no-store',signal:AbortSignal.timeout(10000)});
      if(!r.ok)throw new Error('load');
      const j=await r.json();if(seq!==n||!dialog.open)return;
      state=j;
      if(current()?.id!==window.ME.id){location.replace('/chat');return;}
      render();if(exit)confirmExit(current());
    }catch{if(seq===n){status(err,true);line('pf-cancel',T('Повторить','Retry'),'back',()=>open(exit));}}
  }
  dialog.addEventListener('close',()=>{if(!dialog.open){seq++;btn.setAttribute('aria-expanded','false');}});
  dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
  dialog.addEventListener('click',e=>{if(e.target!==dialog||busy)return;const b=dialog.getBoundingClientRect();if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)dialog.close();});
  dialog.addEventListener('keydown',e=>e.stopPropagation());
  btn.onclick=()=>open();
  dialog.addEventListener('click',e=>e.stopPropagation());
  document.getElementById('logoutBtn').onclick=e=>{e.stopPropagation();open(true);};
  window.premierProfiles=()=>open();
  const qs=new URLSearchParams(location.search);
  if(qs.has('accounts')){
    history.replaceState(null,'',location.pathname+location.hash);
    const canceled=qs.get('reason')?.endsWith('_cancel');
    open(false,qs.get('accounts')==='error'?canceled?T('Вход отменён.','Sign-in cancelled.'):T('Не удалось добавить аккаунт. Повторите вход.','Could not add account. Please try signing in again.'):'');
  }
})();
