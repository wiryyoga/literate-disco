'use strict';
const {copyApp,seed,startServer,rm}=require('../test/helpers');
const assert=require('node:assert/strict'),pp=require('puppeteer-core');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const d=copyApp();let app,b,p;const errors=[];
 try{
  seed(d,{users:[{id:'u1',login:'anna',pcMB:200}]});
  require('fs').writeFileSync(d+'/data/models.json',JSON.stringify([{id:'111111111111',name:'Claude',modelId:'claude-test',baseUrl:'http://127.0.0.1:1/v1',apiKey:'dummy-test-only',weight:1,plans:['free','pro'],vision:process.env.SCREEN!=='320'}]));
  const env={CLOUD_RUNNER:'local',CLOUD_MIN_FREE_MB:'1',PREMIER_CLOUD_DEMO:'1',NODE_OPTIONS:'--require="'+require.resolve('../tests/fixtures/browser-core.cjs')+'"',AGENT_CHECK:'off',PROBE_MODELS:'off'};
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
   const sec=i=>click(`[data-section="${i}"]`),action=name=>click(`[data-lib="${name}"]`),yes=()=>click('.core-capsule__acts button:last-child');
   const open=async()=>{await click('#bclToggle');await p.waitForSelector('#bclBody h4');};
   await open();await sec(1);await click('#bclRemember');await p.waitForSelector('#bclRemember:checked');await pause(200);
   await sec(3);await p.select('#bclSearch','Bing');await p.waitForFunction(()=>BCL.engine()==='Bing');await shot('Mode');await action('close');
   await p.evaluate(()=>brAddress('https://a.example/files?secret=none'));await p.waitForFunction(()=>!!BR.url&&!BR.locks&&!!BR.blob);
   await open();await sec(0);await action('star');await p.waitForSelector('[data-lib=go0]');await shot('Library');await sec(1);await p.waitForSelector('[data-lib=restore]');
   assert(!await p.evaluate(()=>document.querySelector('#bclBody').innerText.includes('secret')));await shot('History');
   await sec(2);await action('links');await click('[data-url]');await yes();await p.waitForSelector('#bclJobs a',{visible:true});await shot('Downloads');
   assert(await p.evaluate(async()=>await (await fetch(document.querySelector('#bclJobs a').href)).text()==='a,b\n1,2\n'));
   await action('folder');await p.waitForSelector('#clList a.clnm',{visible:true});
   assert.equal(await p.evaluate(()=>CL.dir),'~/Downloads');assert.equal(await p.$eval('#clList a.clnm',a=>a.textContent),'report.csv');
   console.log('PASS folder',width);await click('#dclose');await p.waitForSelector('#modal',{hidden:true});await open();await sec(2);
   await action('cloud');await action('file0');await p.waitForFunction(()=>document.querySelector('[data-lib=file0]')?.textContent.includes('report.csv'));await action('file0');await p.waitForSelector('.core-capsule');await pause(220);await shot('Confirm');
   await click('.core-capsule__acts button:first-child');await pause(300);assert(!await p.evaluate(()=>BR.title.startsWith('Shared')));
   await action('file0');await yes();await p.waitForFunction(()=>BR.title==='Shared report.csv');console.log('PASS file saved, cancel + confirmed transfer',width);
   if(width===1320){
    await open();await sec(2);await p.evaluate(()=>{const el=document.getElementById('bclDevice'),dt=new DataTransfer();dt.items.add(new File(['hello'],'sample.txt'));el.files=dt.files;el.dispatchEvent(new Event('change',{bubbles:true}));});await yes();await p.waitForFunction(()=>BR.title==='Shared sample.txt');
    await open();await sec(2);await p.evaluate(()=>PEND.push({name:'draft',text:'test'}));await action('chat');await action('chat0');await yes();await p.waitForFunction(()=>BR.title==='Shared draft.txt');console.log('PASS device and chat');
   }
   await open();await sec(3);await action('privacy');await yes();await p.waitForFunction(()=>BR.private&&!BR.url);await pause(320);
   await p.evaluate(()=>brAddress('https://b.example/private'));await p.waitForFunction(()=>BR.url.includes('private')&&!BR.locks);
   const library=()=>p.evaluate(()=>memApi('/api/browser/library'));
   assert.equal((await library()).history.length,0);
   await open();await sec(3);await action('privacy');await yes();await p.waitForFunction(()=>!BR.private&&!BR.url);await pause(340);
   const h=await library();assert.equal(h.history.length,1);assert.equal(h.history[0].url,'https://a.example/files');assert.equal(h.stars.length,1);
   await open();await sec(1);await action('restore');await yes();await p.waitForFunction(()=>BR.url==='https://a.example/files'&&!BR.locks);
   assert(await p.evaluate(()=>document.querySelector('#bclDrawer').scrollWidth<=document.querySelector('#bclDrawer').clientWidth+1));console.log('PASS cloud',width);
   await click('#brEnd');await yes();
   await p.waitForFunction(()=>!BR.alive&&!BR.tabs.length&&!BL.ws);
   assert.equal(await p.evaluate(async()=>(await memApi('/api/browser/state')).closed),true);
   console.log('PASS stopped',width);await p.close();p=null;
  }
  assert.deepEqual(errors,[]);
 }catch(e){if(p)console.log('DEBUG',await p.evaluate(()=>[document.querySelector('#bclBody')?.innerText,document.querySelector('.core-capsule')?.innerText,document.getElementById('brIssue')?.textContent,BL.phase,BL.frames,BR.doc,BL.ws?.readyState,BR.title,BR.open,BR.alive,BR.locks,BR.url,BR.active,BR.enabled,BR.tabs.length,BR.full,BR.hold,document.activeElement?.id]).catch(()=>0));console.log(app?.log().slice(-650));throw e;}
 finally{await b?.close();await app?.stop();rm(d);}
})().catch(e=>{console.error(e);process.exitCode=1;});
