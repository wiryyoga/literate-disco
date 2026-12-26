'use strict';
const chatEffortUI=(()=>{
  const en=document.documentElement.lang.startsWith('en'), t=(ru,eng)=>en?eng:ru;
  const labels=en?{none:'Off',minimal:'Minimal',low:'Low',medium:'Medium',high:'High',xhigh:'Extra high'}:{none:'Выкл.',minimal:'Минимальная',low:'Низкая',medium:'Средняя',high:'Высокая',xhigh:'Максимальная'};
  const title=t('Глубина рассуждений','Reasoning effort'), favTitle=t('Избранное','Favorites');
  const menu=$('menu'), trigger=$('mbtn'), mobile=matchMedia('(max-width:860px)');
  const svg=d=>`<svg width="17" height="17" viewBox="0 0 24 24" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="1.7" fill="none" aria-hidden="true"><path d="${d}"/></svg>`;
  const star=svg('M12 3 14.85 8.86 21.3 9.8 16.65 14.35 17.75 20.8 12 17.75 6.25 20.8 7.35 14.35 2.7 9.8 9.15 8.86 Z');
  const search=t('Поиск моделей','Search models'), close=t('Закрыть','Close');
  menu.innerHTML=`<div class="mp-find">${svg('M16 16l5 5M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0')}<input type="search" autocomplete="off" spellcheck="false" placeholder="${search}" aria-label="${search}"><button type="button" data-action="close" aria-label="${close}">${svg('M6 6l12 12M18 6 6 18')}</button></div><div class="core-menu__scroll"></div><section class="mp-card" role="group" hidden></section>`;
  const input=menu.querySelector('input'), list=menu.querySelector('.core-menu__scroll'), card=menu.querySelector('section');
  let option,signature,shown,source,enter,leave,dragging=false,stats=new Map(),seq=0;
  const open=()=>menu.classList.contains('open');
  const model=id=>MODELS.find(m=>m.id===id);
  const pref=m=>'m:'+m.id;
  const levels=m=>(m?.efforts||[]).filter(v=>Object.hasOwn(labels,v));
  function value(m){const v=m&&S.effortPrefs?.[pref(m)];return levels(m).includes(v)?v:undefined;}
  const effective=m=>value(m)||m?.effortDefault;
  const auto=t('Авто','Auto');
  const cost=m=>m?.messageCosts?.[effective(m)]??m?.messageCost;
  const priceTitle=t('За запрос','Per request');
  const favorite=m=>S.modelFavorites?.[pref(m)]===true;
  const favLabel=m=>favorite(m)?t('Убрать из избранного','Remove from favorites'):t('В избранное','Add to favorites');
  const iconButton=(action,icon,label,extra='')=>`<button type="button" data-action="${action}" ${extra} aria-label="${esc(label)}">${icon}</button>`;
  function indicator(m){
    const chip=$('mtier');chip.querySelector('.mp-depth')?.remove();
    chip.querySelector('.mp-price')?.remove();
    const price=cost(m);
    if(Number.isSafeInteger(price) && BILL?.quota?.weekly){
      const label=priceTitle+': '+WeeklyUI.ofLimit(price,BILL.quota.limit);
      chip.insertAdjacentHTML('beforeend',`<span class="mp-price" aria-live="polite" data-core-tip="${esc(label)}" aria-label="${esc(label)}">${esc(WeeklyUI.share(price,BILL.quota.limit))}</span>`);
    }
    if(!levels(m).length)return;
    const v=effective(m),n=Object.keys(labels).indexOf(v);
    const text=title+': '+(value(m)?labels[v]:auto);
    chip.insertAdjacentHTML('beforeend',`<span class="mp-depth" role="img" data-core-tip="${text}" aria-label="${text}">${[1,2,3,4,5].map(i=>`<i style="height:${3+2*i}px" class="${i<=n?'lit':''}"></i>`).join('')}</span>`);
  }
  function render(m,build){
    option=build;indicator(m);
    const sig=JSON.stringify([S.model,MODELS.map(x=>[x,locked(x)?tierName(x):null,favorite(x)])]);
    if(sig===signature)return;
    signature=sig;hide();rebuild();
  }
  function rebuild(){
    const term=input.value.trim().toLowerCase(), groups=new Map(), fav=[];
    for (const m of MODELS){
      const dev=m.card?.developer||'';
      if(!`${m.name} ${dev}`.toLowerCase().includes(term))continue;
      if(favorite(m)){fav.push(m);continue;}
      if(!groups.has(dev))groups.set(dev,[]);groups.get(dev).push(m);
    }
    const group=(name,rows)=>`<div class="mp-group">${esc(name)}</div>`+rows.map(m=>`<div class="mp-row" data-id="${esc(m.id)}">${option(m)}${iconButton('fav',star,favLabel(m)+' · '+m.name,`aria-pressed="${favorite(m)}"`)}${iconButton('info',svg('M9 5l7 7-7 7'),t('Подробнее','Details')+' · '+m.name)}</div>`).join('');
    list.innerHTML=(fav.length?group(favTitle,fav):'')+[...groups].map(([name,rows])=>group(name||(groups.size>1||fav.length?t('Другие модели','Other models'):t('Модели','Models')),rows)).join('')||`<p class="mp-empty">${MODELS.length?t('Нет совпадений','No matching models'):t('Нет подключённых моделей','No models connected')}</p>`;
    // Existing menu observer decorates options with tier, vision and live health.
    menu.insertBefore(list,card);
    if(open()){window.Core?.mini?.scan(menu);place();}
  }
  function place(){
    if(!open())return;
    if(mobile.matches){
      menu.style.removeProperty('left');menu.style.removeProperty('top');menu.style.removeProperty('max-height');
      const vv=window.visualViewport;
      menu.style.bottom=(vv?Math.max(0,innerHeight-vv.offsetTop-vv.height):0)+'px';
      menu.style.setProperty('--mp-window',(vv?.height||innerHeight)+'px');
      return;
    }
    menu.style.removeProperty('bottom');
    const b=trigger.getBoundingClientRect(),w=menu.offsetWidth;
    const above=b.top-8, below=innerHeight-b.bottom-8;
    menu.style.maxHeight=Math.min(480,Math.max(above,below)-12)+'px';
    const h=menu.offsetHeight;
    let x=Math.min(innerWidth-w-12,Math.max(12,b.right-w));
    // Reserve room on one side at intermediate desktop widths.
    if(x<334 && innerWidth-x-w<336)x=innerWidth-w-336;
    const y=Math.max(12,Math.min(innerHeight-h-12,above<h+12 && below>above ? b.bottom+8 : above-h));
    menu.style.left=x+'px';menu.style.top=y+'px';
    if(!shown||!source)return;
    const right=x+w+card.offsetWidth+22<=innerWidth;
    card.dataset.side=right?'right':'left';
    const top=source.getBoundingClientRect().top-10;
    card.style.top=(Math.max(10,Math.min(top,innerHeight-card.offsetHeight-10))-y)+'px';
  }
  let origin=null;
  function hide(){
    origin=pending=null;
    clearTimeout(enter);clearTimeout(leave);dragging=false;seq++;
    source?.removeAttribute('data-preview');shown=source=null;card.hidden=true;card.replaceChildren();delete menu.dataset.details;
  }
  const format=n=>n.toLocaleString(en?'en-US':'ru-RU');
  const line=(name,v)=>`<div class="mp-line"><span>${name}</span><strong>${v}</strong></div>`;
  const scale=(name,n)=>n?line(name,`<span class="mp-scale" role="img" aria-label="${n}/10">${Array.from({length:10},(_,i)=>`<i class="${i<n?'lit':''}"></i>`).join('')}</span> ${n}/10`):'';
  function latency(){
    if(!shown)return;
    const ms=stats.get(shown.id);card.querySelector('.mp-lag').innerHTML=ms?line(t('Первый текст · медиана за 24 ч','First text · 24h median'),format(ms)+t(' мс',' ms')):'';
    place();
  }
  function timings(rows){stats=new Map(rows.map(x=>[x.id,x.chats24h?.firstMed]));latency();}
  async function loadLimits(m,id){
    let j;
    try{const r=await fetch('/api/models/limits?id='+encodeURIComponent(m.id));if(r.ok)j=await r.json();}catch{}
    if(seq!==id)return;
    const rows=[[t('Контекст','Context window'),j?.context],[t('Макс. вход','Max input'),j?.input],[t('Макс. ответ','Max output'),j?.output]].filter(([,n])=>Number.isSafeInteger(n)&&n>0);
    const cap=j?.premierOutputCap;
    const msg=j?.state==='unknown'?t('Провайдер не указал лимиты','Provider did not report limits'):t('Лимиты провайдера недоступны','Provider limits unavailable');
    card.querySelector('.mp-limits').innerHTML=rows.length?`<div class="mp-caption">${t('Провайдер · токены','Provider · tokens')}</div>`+rows.map(([name,n])=>line(name,format(n))).join('')+(cap&&cap<j.output?line(t('Потолок ответа Premier','Premier output cap'),format(cap)):''):`<small>${msg}</small>`;
    place();
  }
  function updateLevel(m){
    const vs=levels(m),v=effective(m),i=Math.max(0,vs.indexOf(v||'medium')),slider=card.querySelector('input');
    const price=card.querySelector('.mp-cost');
    if(price)price.textContent=WeeklyUI.ofLimit(cost(m),BILL.quota.limit);
    if(!slider)return;
    slider.value=String(i);slider.style.setProperty('--pos',`${100*i/Math.max(1,vs.length-1)}%`);slider.setAttribute('aria-valuetext',value(m)?labels[v]:auto);
    card.querySelector('select').value=value(m)||'auto';
    const reset=card.querySelector('[data-action=reset]');reset.disabled=!value(m);reset.textContent=auto;
  }
  function show(row,focus=false){
    clearTimeout(enter);clearTimeout(leave);
    if(!open()||!row?.isConnected)return;
    const m=model(row.dataset.id);if(!m)return;
    if(source!==row){
      hide();shown=m;source=row;source.dataset.preview='';menu.dataset.details='';
      const c=m.card||{},vs=levels(m),description=en?c.descriptionEn:c.description;
      card.setAttribute('aria-label',m.name);
      card.innerHTML=`<div class="mp-nav">${iconButton('back',svg('M15 5l-7 7 7 7')+t('Назад','Back'),t('Назад','Back'))}${iconButton('close',svg('M6 6l12 12M18 6 6 18'),close)}</div>
      <header>${PremierLogos.html(m)}<div><b>${esc(m.name)}</b>${c.developer?`<small>${esc(c.developer)}</small>`:''}</div></header>
      ${Number.isSafeInteger(cost(m)) && BILL?.quota?.weekly?line(priceTitle,'<span class="mp-cost" aria-live="polite"></span>'):''}
      ${description?`<p>${esc(description)}</p>`:''}
      ${c.intelligence||c.speed?`<div class="mp-caption">${t('Оценка редакции','Editorial rating')}</div>${scale(t('Интеллект','Intelligence'),c.intelligence)}${scale(t('Скорость','Speed'),c.speed)}`:''}
      <div class="mp-lag"></div>${m.vision?line(t('Изображения','Images'),t('Включены в Premier','Enabled in Premier')):''}
      <div class="mp-limits" aria-live="polite"><small>${t('Запрашиваю лимиты…','Loading provider limits…')}</small></div>
      ${locked(m)?`<p>${esc(tierName(m))}</p>`:vs.length?`<div class="mp-effort"><label>${title}<select aria-label="Effort"><option value="auto">${auto}${m.effortDefault?' · '+labels[m.effortDefault]:''}</option>${vs.map(v=>`<option value="${v}">${labels[v]}</option>`).join('')}</select></label><input id="mpRange" type="range" min="0" max="${vs.length-1}" step="1" ${vs.length===1?'disabled':''} aria-label="${title}"><div class="mp-ticks" aria-hidden="true">${vs.map(()=>'<i></i>').join('')}</div><div class="mp-ends"><span>${labels[vs[0]]}</span><button type="button" data-action="reset"></button><span>${vs.length>1?labels[vs.at(-1)]:''}</span></div>${m.effortMode==='try'&&!m.effortDefault?`<p class="mp-help">${t('Поддержка зависит от провайдера. В режиме «Авто» параметр не передаётся.','Provider support varies. Auto uses the provider default.')}</p>`:''}</div>`:''}
      <div class="mp-actions">${iconButton('fav',star+favLabel(m),favLabel(m),`aria-pressed="${favorite(m)}"`)}${iconButton('pick',locked(m)?t('Тарифы','Plans'):t('Выбрать','Select'),m.name)}</div>`;
      card.hidden=false;card.scrollTop=0;updateLevel(m);latency();window.Core?.mini?.scan(card);loadLimits(m,seq);
    }
    if(focus) (card.querySelector('input:not(:disabled)')||card.querySelector('[data-action=pick]')).focus({preventScroll:true});
  }
  function setLevel(v){
    if(!shown||locked(shown))return;
    const prefs={...S.effortPrefs};if(v)prefs[pref(shown)]=v;else delete prefs[pref(shown)];
    S.effortPrefs=prefs;updateLevel(shown);if(shown.id===S.model)indicator(shown);save();
  }
  function back(){const prev=source;hide();prev?.querySelector('.opt').focus({preventScroll:true});place();}
  card.addEventListener('input',e=>{if(e.target.type==='range')setLevel(levels(shown)[Number(e.target.value)]);});
  card.addEventListener('change',e=>{if(e.target.matches('select'))setLevel(e.target.value==='auto'?undefined:e.target.value);});
  input.addEventListener('input',()=>{hide();rebuild();list.scrollTop=0;});
  menu.addEventListener('click',e=>{
    const b=e.target.closest('[data-action]');if(!b)return;
    e.stopPropagation();const row=b.closest('.mp-row');
    switch(b.dataset.action){
      case 'close':menu.classList.remove('open');trigger.focus({preventScroll:true});break;
      case 'info':show(row,true);break;
      case 'back':back();break;
      case 'pick':source?.querySelector('.opt').click();break;
      case 'reset':setLevel();break;
      case 'fav':{
        const m=row?model(row.dataset.id):shown;if(!m)return;
        const next={...S.modelFavorites};if(favorite(m))delete next[pref(m)];else next[pref(m)]=true;
        S.modelFavorites=next;save();signature=null;hide();rebuild();
        const fresh=list.querySelector(`[data-id="${CSS.escape(m.id)}"]`);
        fresh?.scrollIntoView({block:'nearest'});
        if(!row)show(fresh);else fresh?.querySelector('[data-action=fav]').focus({preventScroll:true});
      }
    }
  });
  // A diagonal trip to the slider can cross several neighbouring rows. While
  // the pointer heads into the card, wait for a pause rather than switching.
  let pending=null;
  menu.addEventListener('pointermove',e=>{
    if(mobile.matches||e.pointerType==='touch'||dragging)return;
    clearTimeout(leave);
    const row=e.target.closest('.mp-row'), x=e.clientX, y=e.clientY;
    if(!row||row===source){
      clearTimeout(enter);pending=null;
      if(row)origin={x,y};
      return;
    }
    let aiming=false;
    if(source&&origin){
      const rect=card.getBoundingClientRect();
      const edge=card.dataset.side==='right'?rect.left:rect.right;
      const part=(x-origin.x)/(edge-origin.x);
      aiming=part>0.04&&part<=1&&y>=origin.y+(rect.top-32-origin.y)*part-8&&y<=origin.y+(rect.bottom+32-origin.y)*part+8;
    }
    if(pending===row&&!aiming)return;
    clearTimeout(enter);pending=row;
    enter=setTimeout(()=>{pending=null;if(row.matches(':hover')){show(row);origin={x,y};}},aiming?650:110);
  });
  menu.addEventListener('pointerleave',()=>{
    if(mobile.matches||dragging)return;pending=null;clearTimeout(enter);clearTimeout(leave);
    leave=setTimeout(()=>{if(!menu.matches(':hover')&&!dragging)hide();},220);
  });
  card.addEventListener('pointerdown',()=>{dragging=true;clearTimeout(leave);});
  for(const name of ['pointerup','pointercancel'])window.addEventListener(name,()=>{dragging=false;});
  list.addEventListener('scroll',()=>{if(!shown||mobile.matches)return;const r=source.getBoundingClientRect(),box=list.getBoundingClientRect();if(r.bottom<=box.top||r.top>=box.bottom)hide();else place();});
  menu.addEventListener('keydown',e=>{
    const row=e.target.closest('.mp-row');
    if(e.key==='Escape'&&!shown){menu.classList.remove('open');trigger.focus({preventScroll:true});e.preventDefault();return;}
    if(e.key==='Escape'&&shown){e.preventDefault();e.stopImmediatePropagation();back();return;}
    if(row&&e.key==='ArrowRight'){e.preventDefault();show(row,true);return;}
    if(e.target===input&&e.key==='Enter'){e.preventDefault();list.querySelector('.opt')?.click();return;}
    if(e.key==='Tab'){
      e.stopImmediatePropagation();const items=[...menu.querySelectorAll('input,select,button')].filter(el=>!el.disabled&&el.getClientRects().length);
      const next=items.indexOf(e.target)+(e.shiftKey?-1:1);
      if(!items[next]){e.preventDefault();menu.classList.remove('open');trigger.focus();}return;
    }
    if(card.contains(e.target)||(e.target===input&&e.key!=='ArrowDown'&&e.key!=='ArrowUp'))e.stopImmediatePropagation();
  },true);
  let refreshing=false;
  async function refreshPrices(){
    if(!BILL?.quota?.weekly||refreshing)return;
    refreshing=true;
    try{
      const response=await fetch('/api/models');
      if(!response.ok)return;
      const rows=await response.json();
      if(!Array.isArray(rows))return;
      for(const row of rows){
        const m=model(row.id);
        if(m){m.messageCost=row.messageCost;m.messageCosts=row.messageCosts;}
      }
      indicator(curModel());
      if(shown)updateLevel(shown);
    }catch{}finally{refreshing=false;}
  }
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden&&BILL?.quota?.weekly){refreshPrices();loadBill();}
  });
  new MutationObserver(()=>{
    if(open()){refreshPrices();place();requestAnimationFrame(place);}else{hide();if(input.value){input.value='';rebuild();}}
  }).observe(menu,{attributes:true,attributeFilter:['class']});
  window.visualViewport?.addEventListener('resize',place);window.visualViewport?.addEventListener('scroll',place);
  addEventListener('resize',place);mobile.addEventListener('change',()=>{hide();place();});
  if(window.ResizeObserver){const obs=new ResizeObserver(place);obs.observe(menu);obs.observe(card);}
  return {render,value,timings,cost};
})();
