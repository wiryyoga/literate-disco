'use strict';
// Real UI and NDJSON parser, deterministic local stream instead of a paid provider.
const {copyApp,seed,startServer,rm}=require('../test/helpers');
const assert=require('node:assert/strict'),pp=require('puppeteer-core');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const d=copyApp(),errors=[];let app,b;
 try{
  seed(d);
  require('fs').writeFileSync(d+'/data/models.json',JSON.stringify([{id:'111111111111',name:'Claude',modelId:'claude-test',baseUrl:'http://127.0.0.1:1/v1',apiKey:'dummy-test-only',weight:1,plans:['free','pro']} ]));
  app=await startServer(d,{AGENT_CHECK:'off',PROBE_MODELS:'off'});
  b=await pp.launch({executablePath:process.env.CHROME_BIN,headless:true,args:process.env.CHROMIUM_SERVERLESS?[...require('@sparticuz/chromium').args.filter(x=>!x.startsWith('--use-')),'--disable-gpu','--disable-dev-shm-usage']:[]});
  await b.defaultBrowserContext().setCookie({name:'premier_session',value:'tok1',url:app.base});
  const width=Number(process.env.SCREEN||1320),mobile=width<500,lang=width===320?'en':'ru';
  const p=(await b.pages())[0]||await b.newPage();p.setDefaultTimeout(12000);
  p.on('pageerror',e=>{console.error('PAGE',e.message);errors.push(e.message);});
  await p.setBypassServiceWorker(true);
  const demo=await b.newPage();
  await demo.setRequestInterception(true);demo.on('request',r=>r.url().startsWith(app.base+'/')||/^(blob:|data:)/.test(r.url())?r.continue():r.abort());
  const frames=[];
  for(const w of [880,375]){
   await demo.setViewport({width:w,height:560});await demo.goto(app.base+'/demo/coffee.html',{waitUntil:'load'});await sleep(400);
   frames.push(await demo.screenshot({type:'jpeg',quality:75}));
  }
  await demo.close();
  const shotIds=frames.map(()=>require('crypto').randomUUID());
  await p.setRequestInterception(true);p.on('request',r=>r.url().startsWith(app.base+'/api/chat/frame?')?r.respond({status:200,contentType:'image/jpeg',body:frames[shotIds.indexOf(new URL(r.url()).searchParams.get('id'))]}):r.url().startsWith(app.base+'/')||/^(blob:|data:)/.test(r.url())?r.continue():r.abort());
  await p.setViewport({width,height:mobile?735:840,isMobile:mobile,hasTouch:mobile});
  await p.goto(app.base+'/chat?lang='+lang,{waitUntil:'domcontentloaded'});
  await p.waitForFunction(()=>typeof curModel==='function'&&curModel()&&typeof send==='function');await sleep(750);
  await p.evaluate(()=>{
   document.documentElement.dataset.theme=document.documentElement.lang==='en'?'light':'dark';
   const real=window.fetch.bind(window);
   window.fetch=(u,...args)=>{
    if(u==='/api/chat')window.optIn=JSON.parse(args[0].body).timeline;
    if(u!=='/api/chat'&&!String(u).startsWith('/api/chat/resume?'))return real(u,...args);
    const body=new ReadableStream({start(controller){window.emit=event=>{controller.enqueue(new TextEncoder().encode(JSON.stringify(event)+'\n'));if(event.fin)controller.close();};}});
    return Promise.resolve(new Response(body,{headers:{'Content-Type':'application/x-ndjson'}}));
   };
   const c={id:uid(),title:'Coffee / UI',msgs:Array.from({length:24},(_,i)=>({id:uid(),r:i%2?'a':'u',t:`Message ${i+1} — `+'Earlier message. '.repeat(7)}))};
   S.chats.unshift(c);S.cur=c.id;render();$('q').value=document.documentElement.lang==='en'?'Check the mobile layout of the coffee shop.':'Проверь меню кофейни на компьютере и телефоне.';send($('q').value);
  });
  await p.waitForFunction(()=>!!window.emit);
  const event=async o=>{await p.evaluate(o=>window.emit(o),o);await sleep(180);};
  const state=()=>p.evaluate(()=>{const el=$('chat');return {top:el.scrollTop,gap:el.scrollHeight-el.scrollTop-el.clientHeight,button:!!document.querySelector('.cv-down:not([hidden])'),lang:document.documentElement.lang};});
  const end=async name=>{const x=await state();assert(x.gap<=1,name+' '+JSON.stringify(x));};
  const stays=async (saved,name)=>{const x=await state();assert(Math.abs(saved.top-x.top)<2,`${name}: expected ${saved.top}, got ${JSON.stringify(x)}`);};
  const done=()=>p.waitForFunction(()=>!busyMap.has(S.cur));
  const jump=async()=>{await p.waitForSelector('.cv-down',{visible:true});if(mobile)await p.tap('.cv-down');else await p.click('.cv-down');await sleep(480);await end('jump');};
  const tr=(ru,en)=>lang==='en'?en:ru;
  const shot=async name=>{if(process.env.SHOTS)await p.screenshot({path:process.env.SHOTS+'/'+name+'-'+width+'.png'});};
  const send=async (...events)=>{await p.evaluate(events=>events.forEach(o=>window.emit(o)),events);await sleep(250);};
  const op=(seq,tool)=>({tl:{seq,tool,status:'running'}}),finish=(seq,status='completed',extra={})=>({tl:{seq,status,durationMs:seq*215,...extra}});
  const image=i=>({tl:{seq:4,frame:{id:shotIds[i],kind:i?'phone':'desktop',until:Date.now()+60000}}});
  const click=sel=>mobile?p.tap(sel):p.click(sel);
  const fit=async()=>{const bad=await p.evaluate(()=>Array.from(document.querySelectorAll('.atl-group,.atl-head,.atl-shot,.atl-live,.atl-approval,.atl-detail summary,.atl-live button')).filter(x=>{let r=x.getBoundingClientRect();return r.width&&(r.left<0||r.right>innerWidth+1);}).map(x=>x.className));assert.deepEqual(bad,[]);};
  assert.equal(await p.evaluate(()=>window.optIn),1);
  await event({t:tr('Сначала проверю, как устроено меню и какие стили отвечают за мобильную версию.','I’ll check the navigation and its mobile styles first.')+'\n\n'});await sleep(400);await end('start');
  const box=await p.$eval('#chat',c=>{const r=c.getBoundingClientRect();return {x:Math.round(r.left+r.width*.48),y:Math.round(r.top+r.height*.33)};});
  if(!mobile){await p.mouse.move(box.x,box.y);await p.mouse.wheel({deltaY:-24});}
  else{
   const cdp=await p.createCDPSession();const touch=(type,dy)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:dy==null?[]:[{x:box.x,y:box.y+dy}]});
   await touch('touchStart',0);for(let i=1;i<=9;i++){await touch('touchMove',i*10);await sleep(35);}await sleep(180);await touch('touchEnd');
  }
  await sleep(300);const up=await state();console.log('input',width,up);assert.equal(up.lang,lang);assert(up.gap>1&&up.top>0);if(!mobile)assert(up.gap<80);
  await send(op(1,'computer_read'),{ag:{cid:'c1',name:'computer_read',args:{path:'coffee.html'}}},finish(1),{agres:{cid:'c1',state:'ok'}},op(2,'computer_run'),{ag:{cid:'c2',name:'computer_run',args:{command:'npm test'},write:true}},finish(2,'completed',{exitCode:0}),{agres:{cid:'c2',state:'ok',out:'PASS layout\nAPI_KEY=mock-sensitive'}});
  await stays(up,'while in a group');
  await event({t:tr('На узком экране кнопка меню перекрывает логотип. Уменьшу отступ и проверю обе версии.','On a narrow screen the menu overlaps the logo. I’ll adjust the spacing and compare both layouts.')+'\n\n'});await sleep(500);await stays(up,'next comment');await jump();
  await send(op(3,'computer_edit'),{ag:{cid:'c3',name:'computer_edit',args:{path:'coffee.html',old:'gap: 28px;',new:'gap: 12px;'},write:true}},finish(3),{agres:{cid:'c3',state:'ok'}},op(4,'check_html'),image(0),image(1),finish(4));
  await event({t:tr('Теперь логотип виден целиком. Осталось проверить, закрывается ли меню после выбора раздела.','The logo fits now. I’ll check whether selecting a section closes the menu.')+'\n\n'});
  await send(op(5,'browser_click'),finish(5),op(6,'browser_wait'));
  await p.waitForFunction(()=>document.querySelectorAll('.atl-shot img').length===2&&[...document.querySelectorAll('.atl-shot img')].every(i=>i.naturalWidth));
  const live=await p.$eval('.atl-live time',x=>x.textContent);await sleep(1150);assert.notEqual(live,await p.$eval('.atl-live time',x=>x.textContent));
  const order=await p.$$eval('.msg.a:last-child > :is(.atl-text,.atl-group,.atl-live)',els=>els.map(e=>e.classList[0]));
  console.log('order',order);assert.deepEqual(order,['md','atl-group','md','atl-group','md','atl-group','atl-live']);
  await fit();await end('live');await shot('Timeline');
  await click('.atl-shot');await p.waitForFunction(()=>document.querySelector('#zoomWin:not([hidden]) #zoomImg')?.naturalWidth===880);await sleep(270);if(!mobile)await shot('Zoom');await click('#zoomClose');await sleep(350);
  await click('.atl-detail summary');await sleep(220);await p.waitForSelector('.atl-detail[open] .agop summary',{visible:true});await click('.atl-detail[open] .agop summary');await sleep(270);
  const out=await p.$eval('.atl-detail[open] .agop[open] .agout',x=>x.textContent);assert(out.includes('PASS layout')&&!out.includes('mock-sensitive'));
  await fit();await shot('Details');await send(finish(6,'failed',{reason:'timeout'}),op(7,'computer_run'),finish(7,'launched'));
  assert.equal(await p.$$eval('.atl-detail[open] .agop[open]',x=>x.length),1);assert.equal(await p.$$eval('.atl-detail .atl-launched,.atl-detail .atl-failed',x=>x.length),2);
  await send({src:[{url:'https://example.org/',title:'Reference',n:1}]},{t:'Test [1].\n\n```html\n<title>First</title>\n```\n'},op(8,'computer_run'),{ag:{name:'computer_run',cid:'c8',args:{command:'npm test'},write:true,ask:true}});
  assert.equal(await p.$$eval('.atl-approval [data-agno]',x=>x.length),1);await fit();
  await send(finish(8,'skipped'),{agres:{cid:'c8',state:'no'}},{t:'Result [1].\n\n```html\n<title>Second</title>\n```\n'},{fin:true});await done();
  const verify=async()=>{assert.equal(await p.$$eval('.atl-group',x=>x.length),4);assert.equal(await p.$$eval('.atl-live,.atl-approval',x=>x.length),0);assert.deepEqual(await p.$$eval('.msg.a:last-child .md .cite',x=>x.map(e=>e.href)),['https://example.org/','https://example.org/']);assert.deepEqual(await p.$$eval('.msg.a:last-child .md [data-art]',x=>x.map(e=>e.dataset.art.split(':').pop())),['0','1']);};
  await verify();await p.evaluate(()=>push());await sleep(450);
  const id=await p.evaluate(()=>S.cur);await p.reload({waitUntil:'domcontentloaded'});await p.waitForFunction(id=>typeof S!=='undefined'&&S.chats.some(c=>c.id===id),{},id);await sleep(650);
  await p.evaluate(id=>{S.cur=id;render();},id);await verify();
  await p.evaluate(()=>{
    window.fetch=(function(real){return (url,...args)=>{
      if(url==='/api/chat/stop'){window.stopId=JSON.parse(args[0].body).mid;return Promise.resolve(Response.json({accepted:true}));}
      if(url!=='/api/chat')return real(url,...args);
      const body=new ReadableStream({start(ctrl){window.emit=ev=>ctrl.enqueue(new TextEncoder().encode(JSON.stringify(ev)+'\n'));args[0].signal.addEventListener('abort',()=>ctrl.error(new DOMException('Stopped','AbortError')));}});
      return Promise.resolve(new Response(body,{headers:{'Content-Type':'application/x-ndjson'}}));
    };})(window.fetch.bind(window));
    $('q').value='Stop test';send('Stop test');
  });
  await p.waitForFunction(()=>!!window.emit);await send({t:'Checking...'},op(1,'browser_wait'));
  await p.waitForSelector('.atl-live [data-task-stop]',{visible:true});await click('.atl-live [data-task-stop]');await done();
  assert(await p.evaluate(()=>{const m=cur().msgs.at(-1);return window.stopId===m.id&&m.cancelled===true&&!document.querySelector('.atl-live')&&!!document.querySelector('.atl-cancelled');}));console.log('PASS stop');console.log('PASS reload, zoom, approvals, positions, statuses, citations, code indices');
  assert.deepEqual(errors,[]);console.log('PASS timeline',width,lang,mobile?'touch':'wheel');
 }finally{await b?.close();await app?.stop();rm(d);}
})().catch(e=>{console.error(e);process.exitCode=1;});
