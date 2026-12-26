// Shared RU/EN sidebar. Keep message history independent from library edits.
const chatLibrary = (() => {
  'use strict';
  const en = document.documentElement.lang === 'en';
  const t = (ru, english) => en ? english : ru;
  const L = {
    rename:t('Переименовать','Rename'), save:t('Сохранить','Save'), cancel:t('Отмена','Cancel'),
    undo:t('Отменить','Undo'), name:t('Название чата','Chat title'), more:t('Действия с чатом','Chat options'),
    pin:t('Закрепить','Pin'), unpin:t('Открепить','Unpin'), pins:t('Закреплённые','Pinned'),
    move:t('Переместить в проект','Move to project'), outside:t('Без проекта','No project'),
    up:t('Выше','Move up'), down:t('Ниже','Move down'), back:t('Назад','Back'),
    share:t('Поделиться','Share'), remove:t('Удалить чат','Delete chat'),
    busy:t('Генерация идёт','Generating'), recent:t('Недавние','Recent'),
    empty:t('Здесь появятся ваши чаты','Your chats will appear here'), none:t('Ничего не найдено','No results'),
    drag:t('Перетащите для сортировки','Drag to reorder')
  };
  const box = $('chats'), pins = $('chatPins'), crumb = $('crumb'), head = $('chatsHead');
  const clist = box.parentElement;
  const find = id => S.chats.find(c => c.id === id);
  const rowFor = id => clist.querySelector(`[data-row="${CSS.escape(id)}"]`);
  const reduced = () => document.documentElement.dataset.coreMotion === 'reduce' || matchMedia('(prefers-reduced-motion:reduce)').matches;
  const title = c => String(c.title || '');
  const pinned = c => Number.isFinite(c.pinRank);
  const byRank = (a,b) => a.pinRank-b.pinRank || (a.id < b.id ? -1 : a.id === b.id ? 0 : 1);
  const visible = () => S.chats.filter(c => (!S.proj || S.proj === c.proj) && (!filter || title(c).toLowerCase().includes(filter)));
  const ordered = () => visible().filter(pinned).sort(byRank);
  const marks = {
    pin:'<path d="m14 3 7 7-2 1-4 4-.4 4.6L4.4 9.4 9 9l4-4zM9 15l-6 6"/>',
    unpin:'<path d="M13 5l1-2 7 7-2 1-1.5 1.5M14 16l.6 3.6L4.4 9.4 8 9M9 15l-6 6M3 3l18 18"/>',
    dots:'<path stroke-width="3.2" d="M5 12h.01M12 12h.01M19 12h.01"/>',
    grip:'<path stroke-width="3" d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01"/>',
    lower:'<path d="M12 5v14M5 12l7 7 7-7"/>', back:'<path d="M19 12H5m7-7-7 7 7 7"/>'
  };
  const icon = name => `<svg class="lib-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${marks[name] || `<use href="#i-${name}"/>`}</svg>`;
  const tool = (cls,label,svg) => `<button type="button" class="lib-tool ${cls}" aria-label="${label}" data-core-tip="${label}">${icon(svg)}</button>`;
  let folded=false, editing=null, dragging=null, note=null, clock=0;
  // Lamport-style stamps, one per field. Concurrent edits of different fields commute.
  // Retain the rank stamp even after unpinning so stale clients cannot resurrect a pin.
  function assign(c, field, value) {
    const previous = c.libraryRev?.[field];
    clock = Math.max(clock+1, Number(previous?.[0] || 0)+1, SYNC.rev+1);
    c.libraryRev = {...c.libraryRev, [field]:[clock,Date.now(),uid()]};
    c[field] = value;
  }
  function merge(keep, other) {
    let changed=false;
    for(const f of ['title','pinRank','proj']) {
      const a=keep.libraryRev?.[f], b=other.libraryRev?.[f];
      if (!Array.isArray(b) || !Number.isSafeInteger(b[0]) || !Object.hasOwn(other,f)) continue;
      if (a && (a[0]>b[0] || (a[0]===b[0] && (a[1]>b[1] || (a[1]===b[1] && a[2]>=b[2]))))) continue;
      keep[f]=other[f]; keep.libraryRev={...keep.libraryRev,[f]:b}; changed=true;
    }
    return changed;
  }
  function row(c) {
    const id=esc(c.id), on=c.id===S.cur, pin=pinned(c);
    return `<div class="item lib-row${on?' on':''}" data-row="${id}"${pin?' data-pinned':''}>
      ${pin?`<i class="lib-grip" data-core-tip="${L.drag}" aria-hidden="true">${icon('pin')}${icon('grip')}</i>`:''}
      <button class="lib-open" type="button" data-c="${id}"${on?' aria-current="page"':''}>
        ${busyMap.has(c.id)?`<i class="busydot" role="img" aria-label="${L.busy}"></i>`:''}<span dir="auto">${esc(title(c))}</span>
      </button>${tool('lib-pencil',L.rename,'edit')}
      <button type="button" class="lib-tool lib-more" aria-label="${L.more}" aria-haspopup="dialog">${icon('dots')}</button>
    </div>`;
  }
  function list() {
    if (editing && !find(editing.id)) finish(false);
    if (editing?.side || dragging) return;
    const cs=visible(), ps=cs.filter(pinned).sort(byRank), rs=cs.filter(c=>!pinned(c));
    const p=S.projects.find(p=>p.id===S.proj), expanded=!folded || !!filter;
    head.hidden=!!ps.length && !rs.length;
    head.textContent=p?(en?`Chats in “${p.name}”`:`Чаты в «${p.name}»`):L.recent;
    pins.hidden=!ps.length;
    const top=ps.length?`<button type="button" class="sec lib-fold" aria-expanded="${expanded}" aria-controls="libPinned" ${filter?'disabled':''}>${L.pins}<small>${ps.length}</small>${icon('down')}</button><div id="libPinned" ${expanded?'':'hidden'}>${ps.map(row).join('')}</div>`:'';
    const bottom=rs.map(row).join('') || (ps.length?'':`<div class="empty-s">${filter?L.none:L.empty}</div>`);
    // Preserve focused controls and scroll position across unrelated renders.
    if (pins._html!==top) { pins.innerHTML=top; pins._html=top; }
    if (box._html!==bottom) { box.innerHTML=bottom; box._html=bottom; }
  }
  function heading(c,p) {
    if(editing && !editing.side) {
      if(editing.id===c?.id) return;
      finish(true);
    }
    const html=(p?`<span class="lib-project" dir="auto">${esc(p.name)}</span>`:'') + (p&&c?'<span aria-hidden="true">/</span>':'') +
      (c?`<button type="button" class="lib-title" aria-label="${L.rename}: ${esc(title(c))}"><b dir="auto">${esc(title(c))}</b>${icon('edit')}</button>`:'');
    if(crumb._html!==html) { crumb.innerHTML=html; crumb._html=html; }
  }
  function refresh() {
    list(); heading(cur(),S.projects.find(p=>p.id===(cur()?cur().proj:S.proj))); placeHL();
  }
  function commit() { save(); push(true); }
  function notify(message,undo) {
    note?.dismiss();
    note=CoreUI.toast({text:message,duration:4300,action:{label:L.undo,onClick:undo}});
    note.el.classList.add('lib-notice');
  }
  function change(c,field,value,message) {
    const prev=c[field]??null;
    if(prev===value) return;
    assign(c,field,value);
    const rev=JSON.stringify(c.libraryRev[field]);
    if(field==='proj' && c.id===S.cur && S.proj) S.proj=value;
    animateList(); commit();
    notify(message,()=>{
      const x=find(c.id); if(!x || JSON.stringify(x.libraryRev?.[field])!==rev) return;
      if(field==='proj' && prev && !S.projects.some(p=>p.id===prev)) return;
      assign(x,field,prev);
      if(field==='proj' && x.id===S.cur && S.proj) S.proj=prev;
      animateList(); commit();
    });
  }
  function animateList() {
    if(reduced() || !clist.animate) return refresh();
    const old=new Map();
    const sc=clist.parentElement, area=sc.getBoundingClientRect();
    for(const r of clist.querySelectorAll('[data-row]')) {
      const y=r.getBoundingClientRect().top;
      if(y>area.top-60 && y<area.bottom+60) old.set(r.dataset.row,y);
    }
    refresh();
    for(const r of clist.querySelectorAll('[data-row]')) {
      const y=old.get(r.dataset.row); if(y==null || !r.offsetHeight) continue;
      const dy=y-r.getBoundingClientRect().top;
      if(dy) r.animate([{transform:`translateY(${dy}px)`,opacity:.5},{transform:'none',opacity:1}],{duration:210,easing:'cubic-bezier(.2,.75,.2,1)'});
    }
  }
  function togglePin(c) {
    if(pinned(c)) return change(c,'pinRank',null,t('Чат откреплён','Chat unpinned'));
    folded=false;
    const rank=S.chats.reduce((n,x)=>pinned(x)?Math.min(n,x.pinRank):n,0)-1024;
    change(c,'pinRank',rank,t('Чат закреплён','Chat pinned'));
  }
  // Permute visible slots only: filtered-out chats retain their position.
  function reorder(id,target) {
    const ps=ordered(), from=ps.findIndex(c=>c.id===id);
    if(from<0 || target<0 || target>=ps.length || target===from) return;
    const all=S.chats.filter(pinned).sort(byRank);
    if(all.some((c,i)=>i && c.pinRank===all[i-1].pinRank)) all.forEach((c,i)=>assign(c,'pinRank',(i+1)*1024));
    const ranks=ps.map(c=>c.pinRank);
    ps.splice(target,0,ps.splice(from,1)[0]);
    ps.forEach((c,i)=>{ if(c.pinRank!==ranks[i]) assign(c,'pinRank',ranks[i]); });
    animateList(); commit(); rowFor(id)?.querySelector('.lib-more').focus({preventScroll:true});
  }
  // A mouse click ends after focusout: rebuilding the list between down and up
  // would discard the click on another chat. Keep the target alive until release.
  let pendingPointer=null;
  document.addEventListener('pointerdown',e=>{
    pendingPointer=editing && !editing.host.contains(e.target) ? {id:e.pointerId} : null;
  },true);
  function released(e) {
    if(!pendingPointer || (e.pointerId!=null && pendingPointer.id!==e.pointerId)) return;
    const done=pendingPointer.finish;pendingPointer=null;
    if(done) setTimeout(done,0);
  }
  for(const event of ['pointerup','pointercancel']) document.addEventListener(event,released,true);
  window.addEventListener('blur',released);
  function edit(id,side) {
    if(editing) finish(true);
    const c=find(id), host=side?rowFor(id):crumb;
    if(!host || !c) return;
    host.classList.add('lib-editing');
    host.innerHTML=`<input type="text" dir="auto" class="lib-input" aria-label="${L.name}" maxlength="120" enterkeyhint="done" autocomplete="off">${tool('lib-save',L.save,'check')}${tool('lib-cancel',L.cancel,'x')}`;
    const input=host.querySelector('input');input.value=title(c);
    editing={host,side,id,input,initial:input.value};
    input.onkeydown=e=>{
      if(e.isComposing || e.keyCode===229 || !['Escape','Enter'].includes(e.key)) return;
      e.preventDefault();e.stopPropagation(); finish(e.key==='Enter',true);
    };
    for(const b of host.querySelectorAll('button')) {
      b.onpointerdown=e=>e.preventDefault();
      b.onclick=e=>{e.stopPropagation();finish(b.classList.contains('lib-save'),true);};
    }
    const onBlur=e=>{
      if(host.contains(e.relatedTarget)) return;
      // Let the current pointer click reach the neighbouring row before rebuilding it.
      const out=()=>{ if(editing?.input===input && !host.contains(document.activeElement)) finish(true); };
      if(pendingPointer) pendingPointer.finish=out;
      else setTimeout(out,0);
    };
    host.addEventListener('focusout',onBlur); editing.onBlur=onBlur;
    host.scrollIntoView({block:'nearest'}); input.focus({preventScroll:true}); input.select();
  }
  function finish(ok,focus=false) {
    if(!editing) return;
    const {host,input,id,side,initial,onBlur}=editing; editing=null;
    host.removeEventListener('focusout',onBlur); host.classList.remove('lib-editing');
    if(side) (pins.contains(host)?pins:box)._html=null; else crumb._html=null;
    const c=find(id), s=input.value.replace(/\s+/g,' ').trim();
    if(c && ok && s && s!==title(c) && input.value!==initial) change(c,'title',s,t('Название изменено','Chat renamed'));
    else refresh();
    if(focus) (side?rowFor(id)?.querySelector('.lib-open'):crumb.querySelector('button'))?.focus({preventScroll:true});
  }
  // With a result open in the workspace, mobile replaces the title with a tab.
  // A tap on the already selected chat tab edits it, not the result tab.
  crumb.parentElement.addEventListener('click',e=>{
    if(mobile() && S.cur && e.target.closest('.view-sw [data-view=chat][aria-pressed=true]')) {
      e.stopPropagation(); edit(S.cur,false);
    }
  });
  crumb.addEventListener('click',e=>{if(e.target.closest('.lib-title') && S.cur) edit(S.cur,false);});
  const menu=document.createElement('dialog');
  menu.className='lib-menu core-glass core-glass--near'; menu.setAttribute('aria-labelledby','lib-caption'); document.body.append(menu);
  let menuId=null, anchor=null;
  const action=(key,label,ic,extra='')=>`<button type="button" data-lib="${key}" ${extra}>${icon(ic)}<span>${esc(label)}</span></button>`;
  function drawMenu(projects=false) {
    const c=find(menuId); if(!c) return menu.close();
    let items='';
    if(projects) {
      items=action('back',L.back,'back')+'<hr>';
      for(const [i,p] of [{id:null,name:L.outside},...S.projects].entries()) {
        const current=(c.proj||null)===p.id;
        items+=action('project',p.name,current?'check':'folder',`data-project="${esc(p.id||'')}" ${current?'disabled':''}`);
      }
    } else {
      const pin=pinned(c), ps=ordered(), index=ps.indexOf(c);
      items=action('rename',L.rename,'edit')+action('pin',pin?L.unpin:L.pin,pin?'unpin':'pin');
      if(pin && ps.length>1) items+=`<div class="lib-order">${action('up',L.up,'up',index<=0?'disabled':'')}${action('down',L.down,'lower',index>=ps.length-1?'disabled':'')}</div>`;
      if(CFG?.growth?.share && c.msgs.some(m=>m.r==='a' && !m.err && (m.t || m.gens?.length))) items+=action('share',L.share,'share');
      if(S.projects.length || c.proj) items+=action('move',L.move,'folder');
      items+='<hr>'+action('remove',L.remove,'trash',`data-del="${esc(c.id)}"`);
    }
    menu.innerHTML=`<div class="lib-handle"><i></i><strong id="lib-caption" dir="auto">${projects?L.move:esc(title(c))}</strong></div>${items}${action('cancel',L.cancel,'x')}`;
    if(!menu.open) menu.showModal();
    placeMenu(); menu.querySelector('button:not(:disabled)')?.focus({preventScroll:true});
    menu.scrollTop=0;
  }
  function placeMenu() {
    if(!menu.open || !anchor) return;
    if(mobile()) { menu.style.removeProperty('left');menu.style.removeProperty('top');return; }
    const w=menu.offsetWidth,h=menu.offsetHeight;
    menu.style.left=Math.max(8,Math.min(innerWidth-w-8,anchor.x))+'px';
    menu.style.top=Math.max(8,Math.min(innerHeight-h-8,anchor.y))+'px';
  }
  function show(row,point) {
    menuId=row.dataset.row;
    if(editing) finish(true);
    row=rowFor(menuId);if(!row) return;
    const r=row.querySelector('.lib-more').getBoundingClientRect();
    anchor=point || {x:r.left-8,y:r.bottom+4};
    $('menu').classList.remove('open');drawMenu();
  }
  menu.addEventListener('click',e=>{
    const b=e.target.closest('button');
    if(!b) {
      const r=menu.getBoundingClientRect();
      if(e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom) menu.close();
      return;
    }
    const c=find(menuId), key=b.dataset.lib;
    if(!c) {menu.close();e.stopPropagation();return;}
    if(key!=='remove') e.stopPropagation(); // deletion goes through the existing Core confirmation
    if(key==='move' || key==='back') return drawMenu(key==='move');
    menu.close();
    if(key==='rename') edit(c.id,true);
    if(key==='pin') togglePin(c);
    if(key==='share') openShare(c);
    if(key==='project') {
      const id=b.dataset.project||null;
      if(!id || S.projects.some(p=>p.id===id)) change(c,'proj',id,t('Чат перемещён','Chat moved'));
    }
    if(key==='up'||key==='down') reorder(c.id,ordered().indexOf(c)+(key==='up'?-1:1));
  });
  menu.addEventListener('keydown',e=>{
    if(e.key==='Escape') {e.preventDefault();e.stopPropagation();menu.close();return;}
    if(!['ArrowUp','ArrowDown','Home','End'].includes(e.key)) return;
    e.preventDefault();const bs=[...menu.querySelectorAll('button:not(:disabled)')].filter(b=>b.offsetHeight);
    const i=bs.indexOf(document.activeElement);bs[e.key==='Home'?0:e.key==='End'?bs.length-1:(i+(e.key==='ArrowUp'?-1:1)+bs.length)%bs.length]?.focus();
  });
  let swipe=null;
  menu.addEventListener('pointerdown',e=>{
    if(!mobile() || !e.target.closest('.lib-handle')) return;
    swipe=e.clientY;menu.setPointerCapture(e.pointerId);
  });
  menu.addEventListener('pointermove',e=>{if(swipe!==null) menu.style.translate=`0 ${Math.max(0,e.clientY-swipe)}px`;});
  for(const ev of ['pointerup','pointercancel']) menu.addEventListener(ev,e=>{
    if(swipe===null) return;
    if(ev==='pointerup' && e.clientY-swipe>65) menu.close();
    menu.style.translate='';swipe=null;
  });
  addEventListener('resize',placeMenu);
  document.addEventListener('keydown',e=>{
    if(e.key!=='F2' || e.isComposing || e.defaultPrevented || editing || menu.open || $('modal').classList.contains('on') || document.querySelector('.core-capsule')) return;
    const r=e.target.closest('[data-row]');
    if(!r && !S.cur) return;
    e.preventDefault();
    if(r) edit(r.dataset.row,true);
    else if(!($('side').classList.contains('mopen') && mobile())) edit(S.cur,false);
    else if(rowFor(S.cur)) edit(S.cur,true);
  });
  // showModal() moves the next touch click to its backdrop or a menu item.
  // Consume the release of the opening gesture only, never the next tap.
  let touch=null, holdClick=false;
  document.addEventListener('pointerdown',()=>{holdClick=false;},true);
  document.addEventListener('click',e=>{
    if(!holdClick || !e.detail) return;
    holdClick=false; e.preventDefault(); e.stopImmediatePropagation();
  },true);
  function clearHold() { if(touch) clearTimeout(touch.timer); touch=null; }
  clist.addEventListener('pointerdown',e=>{
    clearHold(); const row=e.target.closest('[data-row]');
    if(e.pointerType!=='touch' || !row || editing || !e.isPrimary || e.target.closest('.lib-tool')) return;
    touch={x:e.clientX,y:e.clientY,timer:setTimeout(()=>{
      touch=null;
      if(row.isConnected && !menu.open) { holdClick=true; show(row); }
    },470)};
  });
  clist.addEventListener('pointermove',e=>{if(touch && Math.hypot(e.clientX-touch.x,e.clientY-touch.y)>9) clearHold();});
  for(const ev of ['pointerup','pointercancel','touchend']) clist.addEventListener(ev,clearHold);
  clist.addEventListener('contextmenu',e=>{
    const r=e.target.closest('[data-row]'); if(!r || editing) return;
    e.preventDefault();if(touch || e.pointerType==='touch') holdClick=true;clearHold();if(!menu.open) show(r,{x:e.clientX,y:e.clientY});
  });
  clist.addEventListener('click',e=>{
    if(e.target.closest('.lib-fold')) {
      folded=!folded;animateList();pins.querySelector('.lib-fold')?.focus({preventScroll:true});return;
    }
    const r=e.target.closest('[data-row]'); if(!r || r.classList.contains('lib-editing')) return;
    const id=r.dataset.row;
    if(e.target.closest('.lib-more')) {e.stopPropagation();show(r);return;}
    if(e.target.closest('.lib-pencil') || (id===S.cur && e.target.closest('.lib-open span') && !mobile())) {
      e.stopPropagation();edit(id,true);
    }
  });
  // Pointer capture avoids HTML drag-and-drop competing with file uploads.
  let dragStart=0, dragTo=-1;
  function endDrag(apply) {
    if(!dragging) return;
    const id=dragging;dragging=null;
    pins.querySelectorAll('.lib-drag,.lib-before,.lib-after').forEach(r=>r.classList.remove('lib-drag','lib-before','lib-after'));
    if(apply && dragTo>=0) reorder(id,dragTo);
    refresh();
  }
  pins.addEventListener('pointerdown',e=>{
    if(e.pointerType==='touch' || e.button!==0 || !e.target.closest('.lib-grip') || editing) return;
    e.preventDefault(); const r=e.target.closest('[data-row]');
    dragging=r.dataset.row;dragStart=e.clientY;dragTo=-1;pins.setPointerCapture(e.pointerId);
  });
  pins.addEventListener('pointermove',e=>{
    if(!dragging || !pins.hasPointerCapture(e.pointerId) || (dragTo<0 && Math.abs(e.clientY-dragStart)<4)) return;
    const area=clist.parentElement.getBoundingClientRect();
    if(e.clientY<area.top+18) clist.parentElement.scrollTop-=12;
    if(e.clientY>area.bottom-18) clist.parentElement.scrollTop+=12;
    const rows=[...pins.querySelectorAll('[data-row]')], from=rows.findIndex(r=>r.dataset.row===dragging);
    if(from<0) return endDrag(false);
    rows[from].classList.add('lib-drag');
    let i=rows.findIndex(r=>r.getBoundingClientRect().bottom>e.clientY);if(i===-1)i=rows.length-1;
    if(i===dragTo) return;
    dragTo=i;
    pins.querySelectorAll('.lib-before,.lib-after').forEach(n=>n.classList.remove('lib-before','lib-after'));
    if(i!==from) rows[i].classList.add(i<from?'lib-before':'lib-after');
  });
  pins.addEventListener('pointerup',()=>endDrag(true));
  pins.addEventListener('lostpointercapture',()=>endDrag(false));
  window.addEventListener('blur',()=>endDrag(false));
  return {assign,merge,list,heading};
})();
