'use strict';
// Real UI and NDJSON parser, deterministic local stream instead of a paid provider.
const {copyApp,seed,startServer,rm}=require('../test/helpers');
const assert=require('node:assert/strict'),pp=require('puppeteer-core');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const d=copyApp(),errors=[];let app,b,mock;const requests=[],waiting=[];
 try{
  seed(d);
  const fs=require('node:fs');mock=require('node:http').createServer(async (req,res)=>{
   let text='';for await(const chunk of req)text+=chunk;const body=JSON.parse(text);
   if(!body.stream)return res.end(JSON.stringify({choices:[{message:{content:'ok'}}]}));
   requests.push(body);const n=requests.length;
   res.writeHead(200,{'Content-Type':'text/event-stream'});
   const send=delta=>res.write('data: '+JSON.stringify({choices:[{delta}]})+'\n\n');
   const end=delta=>{send(delta);res.end('data: [DONE]\n\n');};
   if(n===1 || n===3){send({content:'Report '+n});waiting.push(()=>end({content:' confirmed'}));}
   else end({content:'Final report: '+n});
  });await new Promise(r=>mock.listen(0,'127.0.0.1',r));
  fs.writeFileSync(d+'/data/settings.json',JSON.stringify({code:false,browser:false,selfcheck:false}));
  require('fs').writeFileSync(d+'/data/models.json',JSON.stringify([{id:'111111111111',name:'Claude',modelId:'claude-test',baseUrl:`http://127.0.0.1:${mock.address().port}/v1`,apiKey:'dummy-test-only',weight:1,plans:['free','pro']},{id:'222222222222',name:'Mock Two',modelId:'alt-test',baseUrl:`http://127.0.0.1:${mock.address().port}/v1`,apiKey:'dummy-test-only',weight:1,plans:['free','pro']} ]));
  app=await startServer(d,{AGENT_CHECK:'off',PROBE_MODELS:'off'});
  b=await pp.launch({executablePath:process.env.CHROME_BIN,headless:true,args:process.env.CHROMIUM_SERVERLESS?[...require('@sparticuz/chromium').args.filter(x=>!x.startsWith('--use-')),'--disable-gpu','--disable-dev-shm-usage']:[]});
  await b.defaultBrowserContext().setCookie({name:'premier_session',value:'tok1',url:app.base});
  const width=Number(process.env.SCREEN||1320),mobile=width<500,lang=width===320?'en':'ru';
  let p=(await b.pages())[0]||await b.newPage();p.setDefaultTimeout(12000);
  p.on('pageerror',e=>{console.error('PAGE',e.message);errors.push(e.message);});
  await p.setBypassServiceWorker(true);
  await p.setRequestInterception(true);p.on('request',r=>r.url().startsWith(app.base+'/')||/^(blob:|data:)/.test(r.url())?r.continue():r.abort());
  await p.setViewport({width,height:mobile?735:840,isMobile:mobile,hasTouch:mobile});
  await p.goto(app.base+'/chat?lang='+lang,{waitUntil:'domcontentloaded'});
  await p.waitForFunction(()=>typeof curModel==='function'&&curModel()&&typeof send==='function');await sleep(750);
  const tr=(a,b)=>lang==='en'?b:a;
  const tap=async sel=>{await p.waitForSelector(sel,{visible:true});if(mobile)await p.tap(sel);else await p.click(sel);await sleep(245);};
  const click=op=>tap('[data-actl="'+op+'"]');
  const type=async text=>p.evaluate(text=>{$('q').value=text;$('q').dispatchEvent(new Event('input',{bubbles:true}));},text);
  const shot=async name=>{if(process.env.SHOTS)await p.screenshot({path:process.env.SHOTS+'/'+name+'-'+width+'.png'});};
  const count=async n=>p.waitForFunction(n=>document.querySelectorAll('.actl-item').length===n,{},n);
  const wait=async fn=>{for(let i=0;i<120;i++){if(fn())return;await sleep(75);}throw Error('Provider timeout '+requests.length);};
  const ready=()=>p.waitForFunction(()=>!busyMap.has(S.cur)&&!cur()?.msgs.at(-1)?.pendingGen);
  const fit=async()=>{const rects=await p.evaluate(()=>[...document.querySelectorAll('.actl button,#q,#send')].filter(b=>b.offsetWidth).map(b=>{const r=b.getBoundingClientRect();return [b.dataset.actl||b.id,r.x,r.right,r.bottom,innerWidth,innerHeight];}));assert(rects.every(x=>x[1]>=-1&&x[2]<=x[4]+1&&x[3]<=x[5]+1),JSON.stringify(rects));};
  p.on('response',r=>{if(r.url().includes('/api/chat/runtime'))console.log('runtime',r.status());});
  const id=await p.evaluate(()=>{
   document.documentElement.dataset.theme=document.documentElement.lang==='en'?'light':'dark';
   const en=document.documentElement.lang==='en';const c={id:uid(),title:'Studio · Coffee',msgs:[{id:uid(),r:'u',t:en?'Suggest ideas for our coffee shop.':'Предложи идеи для сайта кофейни.'},{id:uid(),r:'a',t:en?'Start with a seasonal menu and an interactive map.':'Начни с сезонного меню и карты кофеен. Добавь фильтр по сортам кофе и подборку десертов.'}]};S.chats.unshift(c);S.cur=c.id;S.cloudMode='off';S.model='111111111111';save();render();return c.id;
  });await sleep(850);
  const a=tr('Придумай три названия для сезонного меню','Suggest three seasonal menu names'),z=tr('Напиши короткое описание для каждого','Write a short description for each');
  await type(a);await click('add');await count(1);await type(z);await click('add');await count(2);await fit();await shot('Queue');
  await click('rt');await p.waitForSelector('.rt-sheet[open]',{timeout:4000});
  const change=n=>p.$eval('#rt-cap',(e,n)=>{e.value=n;e.dispatchEvent(new Event('input'))},n);
  for(const [k,max] of [['long',300],['deep',120],['quick',15],['normal',50]]){await tap(`[data-plan=${k}]`);assert.equal(await p.$eval('#rt-cap',e=>+e.max),max);}
  await change(1);assert(await p.$eval('[data-rt=start]',e=>e.disabled));await change(51);assert(await p.$eval('[data-rt=start]',e=>e.disabled));await change(12);
  assert(await p.$eval('.rt-sheet',e=>e.scrollWidth<=e.clientWidth+1&&e.getBoundingClientRect().bottom<=innerHeight&&e.querySelector('footer').getBoundingClientRect().bottom<=innerHeight));await shot('Runtime');assert.equal(requests.length,0);
  await tap('[data-rt=start]');await wait(()=>waiting.length);await p.waitForSelector('[data-actl=rt-stop]');await fit();await shot('Running');
  const status=async()=> (await app.req('POST','/api/chat/runtime',{token:'tok1',body:{op:'status',cid:id}})).json;
  await p.close();assert(p.isClosed());assert.equal(requests.length,1);assert((await status()).live);waiting.shift()();await wait(()=>requests.length===2);
  for(let i=0;i<100&&(await status()).live;i++)await sleep(80);
  assert.equal((await status()).run.state,'done');assert.equal((await status()).run.used,2);assert.equal(requests[1].messages.at(-2).content,'Report 1 confirmed');assert.equal(requests.length,2);console.log('PASS closed tab, server-side execution & history',width);
  p=await b.newPage();p.on('pageerror',e=>errors.push(e.message));await p.setBypassServiceWorker(true);await p.setRequestInterception(true);p.on('request',r=>r.url().startsWith(app.base+'/')||/^(blob:|data:)/.test(r.url())?r.continue():r.abort());
  await p.setViewport({width,height:mobile?735:840,isMobile:mobile,hasTouch:mobile});await p.goto(app.base+'/chat?lang='+lang,{waitUntil:'domcontentloaded'});
  await p.waitForFunction(id=>typeof curModel==='function'&&curModel()&&S.chats.find(c=>c.id===id)?.msgs.length===6,{timeout:8000},id);
  await p.evaluate(id=>{S.cur=id;render();},id);await p.waitForSelector('[data-actl=rt-hide]',{timeout:4000});await sleep(700);
  assert.deepEqual(await p.evaluate(()=>cur().msgs.slice(-4).map(x=>x.t)),[a,'Report 1 confirmed',z,'Final report: 2']);assert.equal(requests.length,2);await fit();await shot('Returned');await click('rt-hide');
  await type(a);await click('add');await count(1);await click('rt');await tap('[data-rt=start]');await wait(()=>waiting.length);
  await p.reload({waitUntil:'domcontentloaded'});await p.waitForFunction(id=>typeof curModel==='function'&&curModel()&&S.chats.find(c=>c.id===id)?.msgs.length===8,{timeout:8000},id);
  await p.evaluate(id=>{S.cur=id;render();},id);await p.waitForSelector('[data-actl=rt-stop]',{timeout:5000});await sleep(850);
  assert(await p.evaluate(()=>!busyMap.has(S.cur)&&!pendingOf(cur())&&!!cur().msgs.at(-1).runtime));assert.equal(requests.length,3);console.log('PASS re-open active run without interactive replay',width);
  await click('rt-stop');await p.waitForSelector('[data-actl=rt-hide]',{timeout:6500});assert.equal((await status()).run.state,'stopped');assert.equal(requests.length,3);assert.deepEqual(errors,[]);console.log('PASS runtime',width,lang,'cap, consent, close, restore, stop');
 }finally{mock?.closeAllConnections();mock?.close();await b?.close();await app?.stop();rm(d);}
})().catch(e=>{console.error(e);process.exitCode=1;});
