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
  await p.setRequestInterception(true);p.on('request',r=>r.url().startsWith(app.base+'/')||/^(blob:|data:)/.test(r.url())?r.continue():r.abort());
  await p.setViewport({width,height:mobile?735:840,isMobile:mobile,hasTouch:mobile});
  await p.goto(app.base+'/chat?lang='+lang,{waitUntil:'domcontentloaded'});
  await p.waitForFunction(()=>typeof curModel==='function'&&curModel()&&typeof send==='function');await sleep(750);
  await p.evaluate(()=>{
   document.documentElement.dataset.theme=document.documentElement.lang==='en'?'light':'dark';
   const real=window.fetch.bind(window);
   window.fetch=(u,...args)=>{
    if(u==='/api/chat')window.optIn=JSON.parse(args[0].body).planner;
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
  const click=sel=>mobile?p.tap(sel):p.click(sel);
  const fit=async()=>{const bad=await p.evaluate(()=>Array.from(document.querySelectorAll('.apl,.apl li,.apl summary,.apl .apl-task,.atl-group,.atl-head,.atl-shot,.atl-live,.atl-approval,.atl-detail summary,.atl-live button')).filter(x=>{let r=x.getBoundingClientRect();return r.width&&(r.left<0||r.right>innerWidth+1);}).map(x=>x.className));assert.deepEqual(bad,[]);};
  assert.equal(await p.evaluate(()=>window.optIn),1);
  await event({t:tr('Сначала проверю, как устроено меню и какие стили отвечают за мобильную версию.','I’ll check the navigation and its mobile styles first.')+'\n\n'});await sleep(400);await end('start');
  const box=await p.$eval('#chat',c=>{const r=c.getBoundingClientRect();return {x:Math.round(r.left+r.width*.48),y:Math.round(r.top+r.height*.33)};});
  if(!mobile){await p.mouse.move(box.x,box.y);await p.mouse.wheel({deltaY:-24});}
  else{
   const cdp=await p.createCDPSession();const touch=(type,dy)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:dy==null?[]:[{x:box.x,y:box.y+dy}]});
   await touch('touchStart',0);for(let i=1;i<=9;i++){await touch('touchMove',i*10);await sleep(35);}await sleep(180);await touch('touchEnd');
  }
  await sleep(300);const up=await state();console.log('input',width,up);assert.equal(up.lang,lang);assert(up.gap>1&&up.top>0);if(!mobile)assert(up.gap<80);
  const title=tr('Проверка меню кофейни','Coffee shop navigation');
  const tasks=[tr('Изучить разметку меню','Inspect the markup'),tr('Исправить отступы в шапке','Adjust header spacing'),tr('Запустить тесты','Run layout tests'),tr('Проверить меню на телефоне','Check mobile navigation'),tr('Проверить переходы по разделам','Check section links'),tr('Проверить длинные названия','Test long labels')];
  const tools=['computer_read','computer_edit','computer_run','browser_open','browser_click','browser_extract'];
  function plan(rev,n,count=5,over={}){
   const items=tasks.slice(0,count).map((text,i)=>({id:i+1,text,kind:['read','change','run','browser','browser','browser'][i],status:over[i]||(i<n?'completed':i===n?'running':'pending'),...(i<n?{proof:{seq:i+2,tool:tools[i]}}:{}),...(i===5?{added:true}:{})}));
   return {workPlan:{title,rev,items}};
  }
  const check=async(n,open=true)=>{assert.equal(await p.$$eval('.apl',e=>e.length),1);assert.equal(await p.$$eval('.apl-completed',e=>e.length),n);assert.equal(await p.$eval('.apl',e=>e.open),open);await fit();};
  await send(plan(1,0),op(2,tools[0]),finish(2),plan(3,1));await stays(up,'plan + read');await check(1);
  await send({t:tr('На узком экране логотип перекрывает меню. Уменьшу отступ и перепроверю переходы.','The logo overlaps the menu. I’ll adjust the spacing and check the links.')+'\n\n'},op(3,tools[1]),finish(3),plan(5,2));
  await sleep(450);await stays(up,'more steps');await jump();
  await send(op(4,tools[2]),finish(4,'completed',{exitCode:0}),plan(6,3),plan(7,3,6),op(5,tools[3]));await sleep(400);await check(3);await end('live');
  assert.equal(await p.$eval('.apl progress',e=>e.value/e.max),.5);assert.equal(await p.$$eval('.apl-new',e=>e.length),1);
  const panel=await p.$eval('.apl',e=>{const r=e.getBoundingClientRect();return [Math.round(r.width),Math.round(r.height),getComputedStyle(e).borderRadius];});assert.equal(panel[2],mobile?'13px':'15px');console.log('Panel',panel);
  await shot('Planner');console.log('PASS live, added item, scroll');
  await click('.apl-completed:nth-child(3) summary');await sleep(300);assert.match(await p.$eval('.apl-proof[open] code',e=>e.innerText),/computer_run.*exit 0/);await shot('Evidence');
  await send(plan(1,0));await check(3);await click('.apl>summary');await sleep(260);await check(3,false);
  await send(finish(5,'failed'),plan(8,3,6,{3:'review',4:'waiting',5:'skipped'}));await check(3,false);
  await click('.apl>summary');await sleep(290);await check(3);assert.equal(await p.$$eval('.apl-review,.apl-waiting,.apl-skipped',e=>e.length),3);
  await send(plan(9,3,6,{3:'failed'}));assert(await p.$('.apl-failed'));
  await send(plan(10,3,6),op(6,'browser_open'),finish(6),plan(11,4,6),op(7,'browser_click'),finish(7),plan(12,5,6),op(8,'browser_extract'),finish(8),plan(13,6,6));
  await check(6,false);await send({t:tr('Проверил меню на двух ширинах. Ссылки открывают нужные разделы.','Checked both layouts. Links now reach the right sections.')},{fin:true});await done();await sleep(400);await check(6,false);await shot('Completed');
  const id=await p.evaluate(async()=>{await push();return S.cur;});await sleep(600);await p.reload({waitUntil:'domcontentloaded'});await p.waitForFunction(id=>typeof S!=='undefined'&&S.chats.some(c=>c.id===id),{},id);await sleep(650);
  await p.evaluate(id=>{S.cur=id;render();toBottom(true);},id);await check(6,false);await click('.apl>summary');await sleep(250);await check(6,true);
  console.log('PASS compact, evidence, reload');
  await p.evaluate(()=>{
    const m=cur().msgs.at(-1);m.workPlan.items[0].text='<img src=x alt=test>';m.workPlan.title='<b>not markup</b>';m.workPlan.items[4].status='running';m.cancelled=true;renderChat();
  });assert.equal(await p.$$eval('.apl img,.apl b,.apl-running',e=>e.length),0);assert(await p.$('.apl-review'));await fit();
  assert.deepEqual(errors,[]);console.log('PASS planner',width,lang,mobile?'touch':'wheel');
 }finally{await b?.close();await app?.stop();rm(d);}
})().catch(e=>{console.error(e);process.exitCode=1;});
