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
   if(n===1){send({content:'Проверяю меню на телефоне. После проверки соберу список правок.'});waiting.push(()=>end({tool_calls:[{index:0,id:'a',type:'function',function:{name:'web_search',arguments:'{}'}}]}));}
   else if(n===2){send({content:'Уточнение получил. Проверю и планшет.'});waiting.push(()=>end({content:' Проверка завершена.'}));}
   else if([4,6,7,9].includes(n)){send({content:'Starting'});waiting.push(()=>end({content:' End'}));}
   else end({content:'OK '+n});
  });await new Promise(r=>mock.listen(0,'127.0.0.1',r));
  fs.writeFileSync(d+'/data/settings.json',JSON.stringify({code:false,browser:false,selfcheck:false}));
  require('fs').writeFileSync(d+'/data/models.json',JSON.stringify([{id:'111111111111',name:'Claude',modelId:'claude-test',baseUrl:`http://127.0.0.1:${mock.address().port}/v1`,apiKey:'dummy-test-only',weight:1,plans:['free','pro']},{id:'222222222222',name:'Mock Two',modelId:'alt-test',baseUrl:`http://127.0.0.1:${mock.address().port}/v1`,apiKey:'dummy-test-only',weight:1,plans:['free','pro']} ]));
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
  const tr=(a,b)=>lang==='en'?b:a;
  const tap=async sel=>{await p.waitForSelector(sel,{visible:true});if(mobile)await p.tap(sel);else await p.click(sel);await sleep(245);};
  const click=op=>tap('[data-actl="'+op+'"]');
  const type=async text=>p.evaluate(text=>{$('q').value=text;$('q').dispatchEvent(new Event('input',{bubbles:true}));},text);
  const shot=async name=>{if(process.env.SHOTS)await p.screenshot({path:process.env.SHOTS+'/'+name+'-'+width+'.png'});};
  const count=async n=>p.waitForFunction(n=>document.querySelectorAll('.actl-item').length===n,{},n);
  const wait=async fn=>{for(let i=0;i<120;i++){if(fn())return;await sleep(75);}throw Error('Provider timeout '+requests.length);};
  const ready=()=>p.waitForFunction(()=>!busyMap.has(S.cur)&&!cur()?.msgs.at(-1)?.pendingGen);
  const fit=async()=>{const rects=await p.evaluate(()=>[...document.querySelectorAll('.actl button,#q,#send')].filter(b=>b.offsetWidth).map(b=>{const r=b.getBoundingClientRect();return [b.dataset.actl||b.id,r.x,r.right,r.bottom,innerWidth,innerHeight];}));assert(rects.every(x=>x[1]>=-1&&x[2]<=x[4]+1&&x[3]<=x[5]+1),JSON.stringify(rects));};
  const id=await p.evaluate(()=>{
   document.documentElement.dataset.theme=document.documentElement.lang==='en'?'light':'dark';const c={id:uid(),title:'Studio · Coffee',msgs:Array.from({length:20},(_,i)=>({id:uid(),r:i%2?'a':'u',t:i%2?'Проверю размеры карточек, отступы и поведение шапки при прокрутке.':'Проверь вёрстку каталога кофейни.'}))};S.chats.unshift(c);S.cur=c.id;S.model='111111111111';render();send('Проверь мобильное меню каталога кофейни.');return c.id;
  });
  await wait(()=>waiting.length);await click('pause');waiting.shift()();await p.waitForFunction(()=>liveMap.get(S.cur)?.steer?.phase==='paused');
  await type(tr('Учитывай и планшет.','Include tablets.'));await click('note');await p.waitForSelector('.actl-note');
  const a=tr('Добавь тёмную тему','Add a dark theme'),btext=tr('Собери архив','Build the archive'),edited=tr('Проверь тему на телефоне','Check theme on mobile');
  await type(a);if(mobile)await click('add');else{await p.focus('#q');await p.keyboard.down('Control');await p.keyboard.press('Enter');await p.keyboard.up('Control');}await count(1);
  await type(btext);await click('add');await count(2);await click('down');assert.equal(await p.$eval('.actl-item>span',e=>e.textContent),btext);
  if(await p.$eval('.actl-item>span',e=>e.textContent)===btext)await tap('[data-row="1"] [data-actl="up"]');
  await click('edit');await type(edited);await click('save-edit');await count(2);assert.equal(await p.$eval('.actl-item>span',e=>e.textContent),edited);
  await type(tr('Проверить ссылки','Check links'));await fit();await shot('Control');await type('');
  await tap('[data-row="1"] [data-actl="remove"]');await tap('.core-capsule__acts button:last-child');await count(1);
  await p.evaluate(()=>push());await sleep(650);await p.reload({waitUntil:'domcontentloaded'});
  await p.waitForFunction(id=>typeof curModel==='function'&&curModel()&&S.chats.some(c=>c.id===id),{},id);await p.evaluate(id=>{S.cur=id;render();},id);
  await p.waitForFunction(()=>liveMap.get(S.cur)?.steer?.phase==='paused');await count(1);await sleep(500);await fit();assert.equal(await p.$$eval('.actl-note',es=>es.length),1);console.log('PASS queue CRUD, pause, clarification, refresh',width);
  await p.evaluate(()=>{$('chat').scrollTop=30;});await sleep(175);await click('resume');await wait(()=>waiting.length);assert.match(requests[1].messages.at(-1).content,/планшет|tablets/);waiting.shift()();await wait(()=>requests.length===3);await ready();await count(0);await sleep(650);assert.equal(requests.length,3);assert(requests[2].messages.at(-1).content.endsWith(edited));assert(Math.abs(await p.evaluate(()=>$('chat').scrollTop)-30)<3,'scroll moved');
  await click('mode');await fit();await shot('Modes');await click('set-chat');await type('Simple text');await tap('#send');await wait(()=>waiting.length);assert(!requests.at(-1).tools);await type('New request');await click('replace');await tap('.core-capsule__acts button:last-child');await wait(()=>requests.length===5);await ready();assert(requests[4].messages.at(-1).content.endsWith('New request'));assert(!requests[4].tools);assert.deepEqual(errors,[]);console.log('PASS control',width,lang,'one dispatch, scroll, modes, stop and replace');
  waiting.splice(0); // discarded callback of the stopped request (#4)
  // A final response without any more tool calls must keep the note and hold the queue.
  await click('mode');await click('set-agent');
  const start=async text=>{await type(text);await tap('#send');await wait(()=>waiting.length);};
  const queue=async text=>{await type(text);await click('add');await count(1);};
  const finish=async total=>{waiting.shift()();await ready();await sleep(1050);assert.equal(requests.length,total);await count(1);};
  await start('Last round');await queue('Queued after clarification');await type('Check tablets too');await click('note');await finish(6);
  await p.waitForSelector('[data-actl="copy-note"]');await click('copy-note');assert.equal(await p.$eval('#q',e=>e.value),'Check tablets too');await shot('Late');await type('');
  await click('next');await wait(()=>waiting.length);assert(!JSON.stringify(requests[6].messages).includes('Check tablets too'));
  await queue('After profile change');await click('mode');await click('set-chat');await finish(7);await fit();await shot('Review');
  const confirm=async accept=>{await click('next');await tap('.core-capsule__acts button:'+(accept?'last':'first')+'-child');await sleep(320);};
  await confirm(false);await count(1);assert.equal(requests.length,7);await confirm(true);await wait(()=>requests.length===8);await ready();await count(0);assert(!requests[7].tools);
  await start('Switch model');await queue('Queued under first model');
  await p.evaluate(()=>{S.model='222222222222';render();});await finish(9);await confirm(true);await wait(()=>requests.length===10);await ready();await count(0);assert.equal(requests[9].model,'alt-test');assert(!requests[9].tools);assert.deepEqual(errors,[]);
  console.log('PASS late note, copy to draft, mode change, decline, confirm, changed model',width);
 }finally{mock?.closeAllConnections();mock?.close();await b?.close();await app?.stop();rm(d);}
})().catch(e=>{console.error(e);process.exitCode=1;});
