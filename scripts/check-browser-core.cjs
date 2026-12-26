'use strict';
const {copyApp,seed,startServer,rm}=require('../test/helpers');
const assert=require('node:assert/strict'),pp=require('puppeteer-core');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const d=copyApp();let app,b,p;const errors=[];
 try{
  seed(d);
  const env={NODE_OPTIONS:'--require="'+require.resolve('../tests/fixtures/browser-core.cjs')+'"',AGENT_CHECK:'off',PROBE_MODELS:'off'};
  for(const k of ['NODE_PATH','LD_LIBRARY_PATH','CHROMIUM_PATH','BROWSER_NO_SANDBOX','TMPDIR','HOME'])if(process.env[k])env[k]=process.env[k];
  app=await startServer(d,env);
  b=await pp.launch({executablePath:process.env.CHROME_BIN,headless:true,args:process.env.CHROMIUM_SERVERLESS?[...require('@sparticuz/chromium').args.filter(x=>!x.startsWith('--use-')&&(process.env.QA_SMALL_RAM==='1'||!x.includes('single-process'))),'--disable-gpu','--disable-dev-shm-usage']:[]});
  await b.defaultBrowserContext().setCookie({name:'premier_session',value:'tok1',url:app.base});
  for(const [width,lang,theme] of [[1320,'ru','dark'],[390,'ru','dark'],[320,'en','light']]){
   if(process.env.SCREEN && width!==Number(process.env.SCREEN))continue;
   p=(await b.pages())[0]||await b.newPage();p.setDefaultTimeout(15000);
   p.on('pageerror',e=>{console.error('PAGE',e.message);errors.push(e.message);});
   await p.setRequestInterception(true);p.on('request',r=>r.url().startsWith(app.base+'/')||/^(blob:|data:)/.test(r.url())?r.continue():r.abort());
   await p.setViewport({width,height:width===320?680:840,isMobile:width<500,hasTouch:width<500});await p.emulateMediaFeatures([{name:'prefers-color-scheme',value:theme},{name:'prefers-reduced-motion',value:'reduce'}]);
   const click=async sel=>{await p.waitForSelector(sel,{visible:true});if(width<500)await p.tap(sel);else await p.click(sel);await pause(100);};
   const ready=async n=>p.waitForFunction(n=>!BR.locks&&BR.tabs.length===n,{},n);
   const shot=async n=>{if(process.env.SHOTS)await p.screenshot({path:process.env.SHOTS+'/'+n+'-'+width+'.png'});};
   await p.goto(app.base+'/chat?lang='+lang,{waitUntil:'domcontentloaded'});await pause(520);
   if(width<500){await click('#openSide');await pause(280);}
   await click('#brLaunch');await p.waitForSelector('#brQuery',{visible:true});await pause(350);
   assert.equal(await p.evaluate(()=>document.documentElement.lang),lang);
   assert(await p.evaluate(()=>BR.enabled));
   const bounds=await p.evaluate(()=>['brTabs','brFull','brUrl','brQuery','brSt','brEnd'].map(id=>{const r=document.getElementById(id).getBoundingClientRect();return [id,Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.right)];}));
   console.log('Layout',width,JSON.stringify(bounds));assert(bounds.every(x=>x[1]>=0&&x[3]>0&&x[4]<=width+1));await shot('Browser');
   await click('#brFull');await p.waitForFunction(()=>BR.full&&document.getElementById('pane').offsetWidth>=innerWidth-2);await pause(160);if(width===1320)await shot('Full');await click('#brFull');
   if(width===1320){
    await click('#brQuery');await p.type('#brQuery','a.example');await p.keyboard.press('Enter');
    await p.waitForFunction(()=>BR.blob&&!BR.locks&&BR.url==='https://a.example/'&&document.getElementById('brFrame').naturalWidth>0);
    const f=await p.$eval('#brFrame',e=>{const r=e.getBoundingClientRect();return [r.left,r.top,r.width,r.height];});assert(Math.abs(f[2]/f[3]-1.6)<.02);
    const first=await p.evaluate(()=>BR.active);
    await p.mouse.click(f[0]+f[2]*.1,f[1]+f[3]*.1,{button:'middle'});await ready(2);
    assert(await p.evaluate(()=>BR.url==='https://a.example/next'&&BR.tabs[0].url==='https://a.example/'));
    await click('.bc-tab.current [data-bc=remove]');await ready(1);
    await p.waitForFunction(id=>BR.active===id&&document.getElementById('brFrame').naturalWidth>0,{},first);
    console.log('PASS middle click: new isolated tab, close returns to original');
    await p.mouse.click(f[0]+f[2]*.1,f[1]+f[3]*.1);await p.waitForFunction(()=>BR.url.endsWith('/next'));
    await click('#brBack');await p.waitForFunction(()=>BR.url==='https://a.example/'&&!BR.locks);
    await click('#brForward');await p.waitForFunction(()=>BR.url.endsWith('/next')&&!BR.locks);
    await click('#brReload');await ready(1);
    await click('#brMore');await click('[data-bc-action=duplicate]');await ready(2);assert.equal(await p.evaluate(()=>BR.url),'https://a.example/next');
    await click('.bc-tab.current [data-bc=remove]');await ready(1);
    await click('#brMore');await click('[data-bc-action=restore]');await ready(2);
    await click('.bc-tab.current [data-bc=remove]');await ready(1);
    await click('#brUrl');await p.keyboard.down('Control');await p.keyboard.press('a');await p.keyboard.up('Control');await p.keyboard.type('best books');await p.keyboard.press('Enter');
    await p.waitForFunction(()=>BR.url.includes('duckduckgo.com/?q=best%20books'));
    console.log('PASS remote Chromium using local fixture: frame + click, back, forward, reload, duplicate, restore, search');
   }else{await click('#brNew');await ready(2);}
   for(let n=await p.evaluate(()=>BR.tabs.length);n<6;n++){await click('#brNew');await ready(n+1);}
   assert(await p.$eval('#brNew',e=>e.disabled));
   const cap=await p.evaluate(async()=>{try{await brSend({type:'new',tab:BR.active});return '';}catch(e){return e.message;}});
   assert.match(cap,lang==='en'?/Up to 6 tabs/:/Доступно до 6 вкладок/);assert.equal(await p.evaluate(async()=>(await memApi('/api/browser/state')).tabs.length),6);
   await click('#brMore');await click('[data-bc-action=pin]');await p.waitForFunction(()=>BR.tabs[0].pinned&&BR.tabs[0].id===BR.active);await shot('Tabs');
   await click('.bc-tab.current [data-bc=remove]');await ready(5);
   await p.waitForFunction(()=>!BR.locks && !document.querySelector('#brMore').disabled && BR.active===BR.tabs[0].id);
   await click('#brMore');await click('[data-bc-action=right]');await p.waitForFunction(()=>BR.active===BR.tabs[1].id);
   await click('#brHold');await p.waitForFunction(()=>!BR.hold&&!BR.locks);assert(await p.$eval('#brUrl',e=>e.disabled));await click('#brHold');await p.waitForFunction(()=>BR.hold&&!BR.locks);
   if(width<500)await click('#pane [data-view=chat]');else await click('#pClose');
   await p.waitForFunction(()=>!BR.open);await pause(150);if(width<500){await click('#openSide');await pause(200);}await click('#brLaunch');await ready(5);
   await click('#brEnd');await p.waitForSelector('.core-capsule button',{visible:true});
   await p.evaluate(()=>Array.from(document.querySelectorAll('.core-capsule button')).find(b=>/Завершить|End session/.test(b.textContent)).click());await p.waitForFunction(()=>!BR.alive);
   console.log('PASS',width,lang,theme,'full screen, tabs 6/6, pin, move, control, reopen, end');await p.close();p=null;
  }
  assert.deepEqual(errors,[]);
 }catch(e){if(p)console.log('DEBUG',await p.evaluate(()=>[document.getElementById('brIssue')?.textContent,BR.open,BR.alive,BR.locks,BR.url,BR.active,BR.enabled,BR.tabs.length,BR.full,BR.hold,document.activeElement?.id]).catch(()=>0));console.log(app?.log().slice(-650));throw e;}
 finally{await b?.close();await app?.stop();rm(d);}
})().catch(e=>{console.error(e);process.exitCode=1;});
