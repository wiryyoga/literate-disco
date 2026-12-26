'use strict';
// Browser -> intercepted /api/sync -> original SQLite store in an isolated copy.
const pp=require('puppeteer-core'),assert=require('node:assert/strict');
const {copyApp,rm}=require('../test/helpers');
const fs=require('node:fs'),path=require('node:path');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const fixture=()=>({projects:[{id:'p1',name:'Design'},{id:'p2',name:'Мой проект'}],chats:['a','b','c','d'].map(id=>({id,title:'Chat '+id,proj:id==='c'?'p1':null,msgs:[{id:'u'+id,r:'u',t:'Q'},{id:'m'+id,r:'a',t:'Answer'}]})),del:[],model:'test'});
const row=id=>`[data-row="${id}"]`, more=id=>`${row(id)} .lib-more`, action=k=>`.lib-menu[open] [data-lib="${k}"]`;
const pins=p=>p.$$eval('#chatPins [data-row]',rs=>rs.map(x=>x.dataset.row));
const settle=p=>p.waitForFunction(()=>!pushing && !anyBusy());
const errors=[];
async function stable(p,sel) {
  await p.$eval(sel,async n=>{for(let i=0;i<3;i++){
    await new Promise(requestAnimationFrame);
    const a=n.getAnimations({subtree:true}).filter(a=>a.effect.getTiming().iterations!==Infinity && a.playState==='running');
    if(!a.length) return;
    await Promise.all(a.map(x=>x.finished.catch(()=>{})));
  }});
}
async function page(browser,store,lang,width,account) {
  const p=await browser.newPage(), phone=width<860;
  await p.evaluateOnNewDocument(id=>{window.ME={id,login:"Test"};},account);
  p.setDefaultTimeout(12000);
  await p.setViewport({width,height:860,isMobile:phone,hasTouch:phone});
  await p.emulateMediaFeatures([{name:'prefers-color-scheme',value:phone?'light':'dark'},{name:'prefers-reduced-motion',value:width===320?'reduce':'no-preference'}]);
  p.on('pageerror',e=>errors.push(e.stack));
  await p.setRequestInterception(true);
  p.on('request',r=>{
    const u=new URL(r.url()), n=u.pathname;
    if(u.hostname!=='localhost') return r.abort();
    const json=data=>r.respond({contentType:'application/json',body:JSON.stringify(data)});
    if(n==='/api/sync') {
      if(r.method()==='GET') return json(store.chats.since(account,Number(u.searchParams.get('since'))));
      const b=JSON.parse(r.postData()), w=store.chats.write(account,b.base,b);
      return json({...store.chats.since(account,b.base),conflicts:w.conflicts,metaConflict:w.metaConflict});
    }
    if(n.startsWith('/api/')) {
      const data={'/api/models':['','thinking','reasoning','effort'].map((think,i)=>({id:i?'m'+i:'test',name:'Test '+i,...require('../model-card').settings({think})})),'/api/config':{growth:{share:true}},'/api/billing':null,'/api/tts':{voices:[]}};
      return json(n in data?data[n]:{});
    }
    const root=path.resolve(__dirname,'../public'),file=path.resolve(root,'.'+n);
    if(!file.startsWith(root+'/') || !fs.existsSync(file) || !fs.statSync(file).isFile()) return r.respond({status:404});
    const types={js:'application/javascript',html:'text/html',css:'text/css',woff2:'font/woff2',svg:'image/svg+xml'};
    return r.respond({contentType:types[n.split('.').pop()]||'application/octet-stream',body:fs.readFileSync(file)});
  });
  await p.goto(`http://localhost:${width+12000}/${lang==='en'?'en/':''}chat.html`,{waitUntil:'domcontentloaded'});
  await p.waitForFunction(()=>S.chats.length===4 && CFG.growth && !pushing);
  if(process.env.PICKER_ONLY) return p;
  if(phone) {await p.tap('#openSide'); await sleep(330);}
  return p;
}
async function act(p,id,key,phone=false) {
  const click=sel=>phone?p.tap(sel):p.click(sel);
  await stable(p,'.clist');
  if(!phone) await p.hover(row(id));
  await click(more(id)); await p.waitForSelector(action(key),{visible:true});await sleep(230);
  await stable(p,'.lib-menu');
  assert(await p.$eval('.lib-menu',m=>{const r=m.getBoundingClientRect();return r.left>=-1 && r.right<=document.documentElement.clientWidth+1 && r.bottom<=document.documentElement.clientHeight+1 && r.top>=-1;}));
  await click(action(key));await sleep(260);
}
async function desktop(p) {
  await p.hover(row('d'));await p.click(`${row('d')} .lib-pencil`);await p.keyboard.type('Delta');
  await p.click('[data-c="a"]',{delay:125});await sleep(240);
  assert.equal(await p.evaluate(()=>S.chats.find(c=>c.id==='d').title),'Delta');
  assert.equal(await p.evaluate(()=>S.cur),'a');
  await p.click('[data-c="a"] span'); await p.waitForSelector('.lib-input');
  await p.keyboard.type('Name <b> & "One"'); await p.keyboard.press('Enter');
  await settle(p);assert.equal(await p.$eval('#crumb b',b=>b.textContent),'Name <b> & "One"');
  assert.equal(await p.$('#crumb b b'),null);
  await p.click('#crumb b');await p.keyboard.type('Cancel');await p.keyboard.press('Escape');
  assert.equal(await p.evaluate(()=>cur().title),'Name <b> & "One"');
  await p.keyboard.press('F2');await p.keyboard.type('   ');await p.keyboard.press('Enter');
  assert.equal(await p.evaluate(()=>cur().title),'Name <b> & "One"');
  await p.hover(row('b'));await p.click(`${row('b')} .lib-pencil`);await p.keyboard.type('Bravo');
  await p.evaluate(()=>render());await p.click('#find');await sleep(260);
  assert.equal(await p.evaluate(()=>S.chats.find(c=>c.id==='b').title),'Bravo');
  await p.keyboard.type('bra');assert.equal(await p.$$eval('[data-row]',rs=>rs.length),1);
  await p.keyboard.press('Backspace');await p.keyboard.press('Backspace');await p.keyboard.press('Backspace');
  console.log('PASS desktop: inline, title, cancel, F2, blank, blur, refresh, search');
  await p.click(row('a'),{button:'right'});await stable(p,'.lib-menu');await p.click(action('pin'));await sleep(260);
  await act(p,'b','pin');assert.deepEqual(await pins(p),['b','a']);
  assert.equal(await p.$$eval('[data-row]',rs=>rs.length),4);
  await p.click('.lib-fold');assert(await p.$eval('#libPinned',el=>el.hidden));await p.click('.lib-fold');await p.evaluate(()=>Promise.all(document.querySelector('.clist').getAnimations({subtree:true}).map(a=>a.finished.catch(()=>{}))));
  const src=await p.$eval(`${row('a')} .lib-grip`,el=>el.getBoundingClientRect().toJSON());
  const target=await p.$eval(row('b'),el=>el.getBoundingClientRect().toJSON());
  await p.mouse.move(src.x+14,src.y+12);await p.mouse.down();await p.mouse.move(src.x+26,src.y+10,{steps:5});await p.mouse.move(target.x+80,target.y+12,{steps:12});await p.mouse.up();await sleep(270);
  assert.deepEqual(await pins(p),['a','b'],'native mouse drag');
  await act(p,'a','pin');assert.deepEqual(await pins(p),['b']);
  await p.waitForSelector('.core-toast:last-child button',{visible:true});await stable(p,'.core-toasts');await p.click('.core-toast:last-child button');await sleep(280);
  assert.deepEqual(await pins(p),['a','b']);
  await act(p,'c','pin');await p.click('[data-p="p1"]');await sleep(220);assert.deepEqual(await pins(p),['c']);
  await p.click('[data-p="p1"]');await sleep(220);
  await act(p,'d','remove');await p.waitForSelector('.core-capsule');await p.keyboard.press('Escape');await p.waitForSelector('.core-capsule',{hidden:true});assert(await p.$(row('d')));
  await act(p,'d','move');await p.click('.lib-menu[open] [data-project="p2"]');await sleep(260);await settle(p);
  assert.equal(await p.evaluate(()=>S.chats.find(c=>c.id==='d').proj),'p2');
  console.log('PASS desktop: right click, pin/unpin, collapse, mouse reorder, undo, project scope and move');
}
async function phone(p,width) {
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
  await act(p,'a','rename',true);await p.keyboard.type('Mobile '+width);await p.tap('.lib-save');await sleep(260);
  assert.equal(await p.evaluate(()=>S.chats.find(c=>c.id==='a').title),'Mobile '+width);
  const r=await p.$eval('[data-c="b"]' ,el=>el.getBoundingClientRect().toJSON());
  await p.touchscreen.touchStart(Math.round(r.x+30),Math.round(r.y+18));await sleep(700);await p.touchscreen.touchEnd();await sleep(220);
  await stable(p,'.lib-menu');
  assert(await p.$('.lib-menu[open]'),'long hold');
  await p.tap(action('pin'));await stable(p,'.clist');assert.deepEqual(await pins(p),['b']);
  await act(p,'a','pin',true);await act(p,'a','down',true);assert.deepEqual(await pins(p),['b','a']);
  await stable(p,'.clist');
  await p.tap(more('a'));await p.waitForSelector('.lib-menu[open]');
  await stable(p,'.lib-menu');
  const y=await p.$eval('.lib-handle',e=>e.getBoundingClientRect().top+12);
  await p.touchscreen.touchStart(110,Math.round(y));await p.touchscreen.touchMove(110,Math.round(y+100));await sleep(80);await p.touchscreen.touchEnd();await sleep(100);
  assert.equal(await p.$('.lib-menu[open]'),null,'swipe');
  await stable(p,'.clist');await stable(p,'.core-toasts');await p.tap('[data-c="a"]');await sleep(360);
  await p.waitForSelector('#crumb b',{visible:true});await stable(p,'#side'); await p.tap('#crumb b');await p.keyboard.type('Top '+width);await p.tap('.lib-save');await settle(p);
  assert.equal(await p.evaluate(()=>cur().title),'Top '+width);
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
  await p.evaluate(()=>{const card=document.createElement('button');card.dataset.art='demo';$('col').append(card);});
  await p.waitForSelector('.top.has-sw [data-view=chat]',{visible:true});
  await p.tap('.top.has-sw [data-view=chat]');await p.waitForSelector('.crumb .lib-input',{visible:true});
  await p.keyboard.type('Tab '+width);await p.tap('.lib-save');await settle(p);
  assert.equal(await p.evaluate(()=>cur().title),'Tab '+width);
  console.log('PASS mobile',width,'rename, long press, pin, move down, swipe, header, layout');
}
async function concurrent(pc,other,store) {
  assert.deepEqual(await pins(other),['c','a','b']);assert.equal(await other.$eval('[data-c="b"] span',s=>s.textContent),'Bravo');
  await pc.bringToFront();await pc.evaluate(()=>{const c=S.chats.find(x=>x.id==='b');busyMap.set('b',{});c.msgs[1].t='longer response being streamed';});
  await other.bringToFront();await act(other,'b','rename',true);await other.keyboard.type('From phone');await other.keyboard.press('Enter');await settle(other);
  await pc.bringToFront();await pc.evaluate(async()=>{busyMap.delete('b');await push();});await settle(pc);
  let c=store.chats.full('shared').state.chats.find(c=>c.id==='b');assert.equal(c.title,'From phone');assert.equal(c.msgs[1].t,'longer response being streamed');
  await pc.evaluate(()=>{const c=S.chats.find(x=>x.id==='a');busyMap.set('a',{});c.msgs.at(-1).t='still live';});
  await act(pc,'a','rename'); await pc.keyboard.type('Renamed live');await pc.keyboard.press('Enter');
  assert(await pc.evaluate(()=>busyMap.has('a')));assert.equal(store.chats.full('shared').state.chats.find(c=>c.id==='a').msgs.at(-1).t,'Answer');
  await pc.evaluate(async()=>{busyMap.delete('a');settleRemote('a');await push();});await settle(pc);
  await other.bringToFront();await other.evaluate(()=>pull());await settle(other);
  assert.equal(await other.$eval('[data-c="a"] span',el=>el.textContent),'Renamed live');
  console.log('PASS SQLite, cross-language sync, longer response + remote edit, rename while busy without partial upload');
}
(async()=>{
  const dir=copyApp();let store,b;
  try {
    store=require(dir+'/db');store.chats.replace('shared',fixture());
    b=await pp.launch({executablePath:process.env.CHROME_BIN,headless:true,args:process.env.CHROMIUM_SERVERLESS?[...require('@sparticuz/chromium').args]:[]});
    if(process.env.PICKER_ONLY){
      for(const [lang,w] of [['ru',1366],['en',320]]) {
        const p=await page(b,store,lang,w,'shared');await p.waitForSelector('#menu [data-id="test"]');
        await p.click('#mbtn');await sleep(320);
        for(const id of ['test','m1','m2','m3']){
          const row=`#menu [data-id="${id}"]`;
          if(w===320)await p.tap(row+' [data-action="info"]');else {await p.hover(row+' .opt');await sleep(300);}
          const sel='#menu .mp-effort select';await p.waitForSelector(sel,{visible:true,timeout:3500});
          await p.focus(sel);await p.select(sel,'high');assert.equal(await p.evaluate(id=>chatEffortUI.value(MODELS.find(x=>x.id===id)),id),'high');
          await p.select(sel,'auto');assert.equal(await p.evaluate(id=>chatEffortUI.value(MODELS.find(x=>x.id===id)),id),undefined);
          assert(await p.$eval(sel,n=>n.getBoundingClientRect().right<=innerWidth+1));
          if(w===320)await p.tap('#menu [data-action="back"]');else await p.keyboard.press('Escape');await sleep(180);
        }
        console.log('PASS Effort dropdown and auto, 4 modes',lang,w);await p.close();
      }
      assert.deepEqual(errors,[]);return;
    }
    if(!process.env.PHONE_ONLY){
    const pc=await page(b,store,'ru',1366,'shared');await desktop(pc);
    const other=await page(b,store,'en',390,'shared');await concurrent(pc,other,store);await other.close();await pc.close();}
    for(const [lang,w] of [['ru',390],['en',320]]) {store.chats.replace(String(w),fixture());const p=await page(b,store,lang,w,String(w));await phone(p,w);await p.close();}
    assert.deepEqual(errors,[]);
  } catch(e) { console.error(e,errors);process.exitCode=1; }
  finally {if(b)await b.close();store?.db.close();rm(dir);}
})();
