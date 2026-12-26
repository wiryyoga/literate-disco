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
  const {ts,frames,plans}=JSON.parse(require('fs').readFileSync(process.env.QA_CAPTURE,'utf8'));
  await p.setRequestInterception(true);p.on('request',r=>r.url().startsWith(app.base+'/api/chat/frame?')?r.respond({status:200,contentType:'image/jpeg',body:Buffer.from(frames[new URL(r.url()).searchParams.get('id')],'base64')}):r.url().startsWith(app.base+'/')||/^(blob:|data:)/.test(r.url())?r.continue():r.abort());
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
  const checks=ts.filter(x=>x.review);
  const play=async i=>send(...ts.filter(x=>x.seq===checks[i].seq).map(x=>({tl:x.frame?{...x,frame:{...x.frame,until:Date.now()+60000}}:x})));
  const comment=(a,b)=>event({t:tr(a,b)+'\n\n'});
  const plan=i=>event({workPlan:lang==='ru'?plans[i]:{...plans[i],title:'Menu',items:plans[i].items.map((x,j)=>({...x,text:j?'Check menu':'Create files'}))}});
  const open=async i=>{
    const attr=await p.$$eval('.atl-group .atl-detail>summary',(els,i)=>{els[i].id='qa-'+i;els[i].scrollIntoView({block:'center'});return '#qa-'+i;},i);
    await sleep(240);await click(attr);await sleep(320);
  };
  const center=async i=>{await p.$$eval('.atl-group',(els,i)=>els[i].scrollIntoView({block:'center'}),i);await sleep(450);};
  const audit=async (i,count)=>{
    await center(i);await fit();assert.equal(await p.$$eval('.atl-detail[open] .atl-screen',items=>items.length),count);
    assert(await p.evaluate(()=>Array.from(document.querySelectorAll('.atl-detail[open] .atl-screen')).every(e=>e.scrollWidth<=e.clientWidth+1&&e.getBoundingClientRect().right<=innerWidth)));
  };
  await comment('Проверю загрузку сайта на двух экранах, затем попробую открыть меню.','I’ll check both layouts, then try opening the menu.');await plan(0);await play(0);
  await comment('В app.js ошибка на первой строке. На телефоне страница шире экрана на 460 пикселей. Исправлю оба места.','The first line of app.js failed. The mobile layout is 460 px too wide. I’ll fix both.');await plan(1);
  await open(0);await audit(0,2);assert.equal(await p.$$eval('.atl-screen-issue',x=>x.length),2);assert.match(await p.$eval('.atl-report',x=>x.textContent),/460 px/);await shot('Diagnostic');
  await play(1);await center(0);await audit(0,2);await open(0);
  await comment('После правки ошибок при загрузке нет. Осталось убедиться, что кнопка открывает меню.','Both pages loaded without errors. I’ll now test the menu button.');await play(2);await plan(2);await comment('На компьютере и телефоне меню появилось после нажатия.','The menu opened on both screens.');
  await send(...ts.filter(x=>x.seq===-400).map(tl=>({tl})),{fin:true});await done();
  await open(2);await audit(2,2);assert.equal(await p.$$eval('.atl-detail[open] .atl-screen-pass',x=>x.length),2);assert.match(await p.$eval('.atl-detail[open] .atl-report',x=>x.textContent),/1 \/ 1/);
  await shot('Interaction');await open(2);await open(3);assert.match(await p.$eval('.atl-files',x=>x.textContent),/1 \/ 2/);await open(3);
  await p.evaluate(()=>push());await sleep(500);const id=await p.evaluate(()=>S.cur);await p.reload({waitUntil:'domcontentloaded'});await p.waitForFunction(id=>typeof S!=='undefined'&&S.chats.some(c=>c.id===id),{},id);await sleep(650);
  await p.evaluate(id=>{S.cur=id;render();},id);await open(1);await audit(1,2);assert.match(await p.$eval('.atl-detail[open] .atl-report',x=>x.textContent),/без нажатий|no clicks/);
  assert.deepEqual(errors,[]);console.log('PASS intelligence',width,lang,'issues, checks, delivery, reload');
 }finally{await b?.close();await app?.stop();rm(d);}
})().catch(e=>{console.error(e);process.exitCode=1;});
