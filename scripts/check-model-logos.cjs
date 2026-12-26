'use strict';
// Local UI QA: mock provider IDs and the verified Telegram fixture only.
const pp=require('puppeteer-core'),assert=require('node:assert/strict'),fs=require('node:fs');
const {copyApp,seed,startServer,rm}=require('../test/helpers');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const examples=[['Claude Opus 5.5','anthropic/claude-opus-5-5','claude'],['GPT-6.3 Astra','openai/gpt-6.3-astra','openai'],['DeepSeek V4.1 Flash','deepseek/deepseek-v4.1-flash','deepseek'],['Qwen4 35B A3B','qwen/qwen4-35b-a3b','qwen'],['GLM-5.3-Flash','z-ai/glm-5.3-flash','zai'],['Kimi K2.5','moonshotai/kimi-k2.5','kimi'],['Gemini Pro','google/gemini-pro','gemini'],['Grok','x-ai/grok','grok'],['Моя модель','private-route/opaque-id','premier']];
const rows=examples.map(([name,modelId],i)=>({id:String(111111111111+i),name,modelId,baseUrl:'http://127.0.0.1:1/v1',apiKey:'dummy-test-only',weight:1,plans:['free','pro'],vision:true}));
(async()=>{
 const dir=copyApp();let app,b;const errors=[];
 try{
  seed(dir);fs.writeFileSync(dir+'/data/models.json',JSON.stringify(rows));
  app=await startServer(dir,{PROBE_MODELS:'off',AGENT_CHECK:'off',NODE_OPTIONS:'--require="'+require.resolve('../tests/fixtures/verified-telegram.cjs')+'"'});
  b=await pp.launch({executablePath:process.env.CHROME_BIN,headless:true,args:process.env.CHROMIUM_SERVERLESS?[...require('@sparticuz/chromium').args.filter(x=>!x.startsWith('--use-')&&!x.includes('single-process')),'--disable-gpu','--disable-dev-shm-usage']:[]});
  await b.defaultBrowserContext().setCookie({name:'premier_session',value:'tok1',url:app.base});
  async function page(path,w=1320,theme='dark'){
   const p=await b.newPage();p.setDefaultTimeout(10000);p.on('pageerror',e=>{errors.push(e.message);console.error('PAGE',e.message.slice(0,170));});
   await p.setRequestInterception(true);p.on('request',r=>r.url().startsWith(app.base+'/')||r.url().startsWith('data:')||r.url().startsWith('blob:')?r.continue():r.abort());
   await p.setViewport({width:w,height:w<500?800:930,hasTouch:w<500,isMobile:w<500});await p.emulateMediaFeatures([{name:'prefers-color-scheme',value:theme},{name:'prefers-reduced-motion',value:'reduce'}]);
   await p.goto(app.base+path,{waitUntil:'domcontentloaded'});return p;
  }
  const check=async (p,selector,key)=>{await p.waitForSelector(selector,{visible:true});const result=await p.$eval(selector,el=>[el.dataset.logo,el.offsetWidth>10,getComputedStyle(el,'::before').maskImage.includes('data:image/svg+xml'),getComputedStyle(el,'::before').backgroundImage.includes('gradient')]);assert.deepEqual(result,[key,true,true,true],selector+': '+result);};
  const id=rows.at(-1).id,base=`#mlist [data-id="${id}"]`,choice=base+' [data-logo-choice]';
  let p=await page('/panelp#models',390);await p.waitForSelector('#pw',{visible:true});await p.type('#pw','Test-Admin-Pass-2026');await p.keyboard.press('Enter');
  for(const [value,key] of [['claude','claude'],['','kimi']]){
   await p.waitForSelector(base+' [data-medit]');await p.click(base+' [data-medit]');await p.waitForSelector(choice,{visible:true});
   if(value){await p.$eval(base+' [name=modelId]',e=>{e.value='moonshotai/kimi-k2.5-internal';e.dispatchEvent(new Event('input',{bubbles:true}));});await check(p,base+' [data-logo-preview] .pml','kimi');}
   else assert.equal(await p.$eval(choice,e=>e.value),'claude');
   await p.select(choice,value);await check(p,base+' [data-logo-preview] .pml',key);
   const response=p.waitForResponse(r=>r.url().endsWith('/api/admin/models/'+id)&&r.request().method()==='PATCH');
   await p.click(base+' [data-meditf] .btns .pri');const r=await response;assert.equal(r.status(),200);await pause(240);
   await p.reload({waitUntil:'domcontentloaded'});await check(p,base+' .nm .pml',key);
   for(const url of ['/api/models','/api/models/status','/api/dev/state']){
    const s=await app.req('GET',url,{token:'tok1'});assert.equal(s.status,200,url);assert.doesNotMatch(s.text,/kimi-k2.5-internal|dummy-test-only/);assert.equal((s.json.models||s.json).find(m=>m.name==='Моя модель').logo,key,url);
   }
   console.log('PASS admin 390, preview, save, reload, catalog + status + API',value||'auto');
  }
  await p.close();
  for(const [w,lang,theme] of [[1190,'ru','dark'],[320,'en','light'],[390,'ru','dark']]){
   p=await page('/chat?lang='+lang,w,theme);await p.waitForSelector('#menu .opt .pml');
   await p.evaluate(theme=>{document.documentElement.setAttribute('data-theme',theme);S.model=MODELS[1].id;renderTop();},theme);
   await check(p,'#mcore .pml','openai');await p.click('#mbtn');await pause(400);await check(p,'#menu .opt.on .pml','openai');
   const styles=await p.evaluate(()=>{
    const compact=document.querySelector('#mcore .pml'), tile=document.querySelector('#menu .opt.on .pml');
    return [getComputedStyle(compact,'::after').display,getComputedStyle(tile,'::after').maskImage.includes('data:image/png'),getComputedStyle(tile).backgroundImage.includes('radial-gradient'),tile.offsetWidth>=24 && tile.offsetWidth===tile.offsetHeight];
   });assert.deepEqual(styles,['none',true,true,true]);
   const marks=await p.$$eval('#menu .opt .pml',nodes=>nodes.map(el=>el.dataset.logo));assert.deepEqual(marks,examples.map((x,i)=>i===8?'kimi':x[2]));
   assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1 && document.getElementById('mname').getBoundingClientRect().width>12));
   if(process.env.LOGO_SHOTS){await p.mouse.move(1,1);await pause(300);await (await p.$('#menu')).screenshot({path:process.env.LOGO_SHOTS+'/menu-'+w+'.png'});}
   const top='#menu .mp-row[data-id="'+rows[0].id+'"]';
   if(w<500)await p.tap(top+' [data-action="info"]');else await p.hover(top+' .opt');
   await check(p,'#menu .mp-card header .pml','claude');
   await p.evaluate(()=>{document.querySelector('#menu [data-action=pick]').click();});await check(p,'#mcore .pml','claude');
   await p.evaluate(()=>{S.chats.unshift({id:'qa',title:'QA',msgs:[{id:'a1',r:'a',t:'Test',m:'Моя модель'},{id:'a2',r:'a',t:'Test',m:'Retired',brandKey:'gemini'}]});S.cur='qa';renderChat();});
   await check(p,'[data-id="a1"] .who .pml','kimi');await check(p,'[data-id="a2"] .who .pml','gemini');
   console.log('PASS menu, selected model, effort card, answers',w,lang,theme);await p.close();
  }
  p=await page('/status.html',390);await check(p,'.m-top .pml','claude');await p.close();
  p=await page('/developers?lang=en#models');await check(p,'.mcard .mc-top .pml','claude');await p.close();console.log('PASS status + developers');
  assert.deepEqual(errors,[]);
 }finally{await b?.close();await app?.stop();rm(dir);}
})().catch(e=>{console.error(e);process.exitCode=1;});
