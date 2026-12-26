'use strict';
const pp=require('puppeteer-core'),assert=require('node:assert/strict'),fixture=require('../tests/fixtures/profile-provider.cjs');
const sleep=ms=>new Promise(done=>setTimeout(done,ms));
(async()=>{
 const f=await fixture();let browser;
 try{
  browser=await pp.launch({executablePath:process.env.CHROME_BIN,headless:true,args:process.env.CHROMIUM_SERVERLESS?[...require('@sparticuz/chromium').args.filter(x=>x!=='--disable-web-security')]:[]});
  const p=await browser.newPage(),errors=[];
  p.on('pageerror',e=>{errors.push(e.message);console.log('page error',e.message.slice(0,140));});
  p.setDefaultTimeout(10000);
  const click=async sel=>{await p.waitForSelector(sel,{visible:true});if(p.viewport()?.hasTouch)await p.tap(sel);else await p.click(sel);};
  const navigate=async sel=>Promise.all([p.waitForNavigation({waitUntil:'domcontentloaded'}),click(sel)]);
  const profile=async n=>{await p.waitForFunction(id=>window.ME?.id===id&&!!window.premierProfiles,{},'u'+n);await sleep(260);};
  const open=async()=>{
   if(await p.$eval('#openSide',b=>!b.hidden&&!document.querySelector('#side').classList.contains('mopen'))){await click('#openSide');await sleep(350);}
   await click('#profilesBtn');await p.waitForSelector('#profiles[open] .pf-main');await p.$eval('#profiles',async d=>{await Promise.all(d.getAnimations().filter(a=>a.animationName==='pf-arrive').map(a=>a.finished));});
   const bounds=await p.$eval('#profiles',el=>{const {x,y,right,bottom}=el.getBoundingClientRect();return [x,y,right-innerWidth,bottom-innerHeight,el.scrollWidth-el.clientWidth];});
   assert(bounds[0]>=-1&&bounds[1]>=-1&&bounds.slice(2).every(v=>v<=1),String(bounds));
  };
  const add=async n=>{await open();await click('.pf-add');await navigate('[data-provider=github]');await navigate('#choose'+n);await profile(n);};
  const to=async n=>{await open();await navigate(`button[data-profile="u${n}"]`);await profile(n);};
  try{
   await p.setViewport({width:1280,height:800});await p.goto(f.srv.base+'/login?lang=ru',{waitUntil:'domcontentloaded'});
   await navigate('#ghbtn');await navigate('#choose1');await profile(1);
   await p.type('#q','My first draft');await add(2);
   assert.equal(await p.$eval('#q',q=>q.value),'');await to(1);assert.equal(await p.$eval('#q',q=>q.value),'My first draft');
   console.log('PASS desktop: provider, switch, private draft and return');
   await click('#meBtn');await p.waitForSelector('#modal[data-core-state=open] #manageProfiles',{visible:true});await click('#manageProfiles');await p.waitForSelector('#profiles[open] .pf-main');await p.waitForSelector('#modal[hidden]');
   assert(await p.$eval('#profiles',d=>d.open&&!d.inert));await click('.pf-top .pf-icon');
   console.log('PASS settings entry');
   await open();
   await p.evaluate(()=>{
     const normal=window.fetch;
     window.fetch=(url,o)=>url==='/api/sync'&&o?.method==='POST'?Promise.resolve(new Response('{}',{status:503})):normal(url,o);
     S.projects.push({id:'offline-test',name:'Offline test'});
     window.restoreNetwork=()=>{window.fetch=normal;};
   });
   await click('button[data-profile="u2"]');await p.waitForSelector('#profiles .pf-bad');
   assert.equal(await p.evaluate(()=>window.ME.id),'u1');
   assert.match(await p.$eval('.pf-bad',e=>e.textContent),/синхронизированы/);
   await p.evaluate(()=>window.restoreNetwork());
   await navigate('button[data-profile="u2"]');await profile(2);
   assert.equal(await p.evaluate(()=>S.projects.some(x=>x.id==='offline-test')),false);
   await to(1);assert(await p.evaluate(()=>S.projects.some(x=>x.id==='offline-test')));
   console.log('PASS failed sync blocks switch, retry saves isolated project');
   await p.setViewport({width:320,height:660,isMobile:true,hasTouch:true});await p.goto(f.srv.base+'/chat?lang=en',{waitUntil:'domcontentloaded'});await profile(1);
   await add(3);await add(4);await open();
   assert.equal((await p.$$('.pf-row')).length,4);assert.equal(await p.$('.pf-add'),null);assert.equal(await p.$eval('#profilesHeading',h=>h.textContent),'Accounts');
   console.log('PASS 320px EN: 4 accounts, max slots, no overflow');
   await click('.pf-row:not(.selected) .pf-remove');await click('.pf-confirm');await p.waitForSelector('.pf-add');assert.equal((await p.$$('.pf-row')).length,3);
   await click('.pf-top .pf-icon');await add(5);
   console.log('PASS remove and replace profile');
   const other=await browser.newPage();await other.goto(f.srv.base+'/chat',{waitUntil:'domcontentloaded'});await other.waitForFunction(()=>window.ME?.id==='u5');await p.bringToFront();
   await to(4);await other.waitForFunction(()=>window.ME?.id==='u4',{timeout:10000});await other.close();
   console.log('PASS active account update in second tab');
   await p.setViewport({width:390,height:844,isMobile:true,hasTouch:true});
   await open();const next=await p.$eval('.pf-row:not(.selected) .pf-main',b=>b.dataset.profile);
   await click('.pf-top .pf-icon');await click('#logoutBtn');await navigate('.pf-confirm');await profile(Number(next.slice(1)));
   await open();assert.equal((await p.$$('.pf-row')).length,3);
   console.log('PASS 390px: sign out current profile, keep three');
   await click('.pf-all');await navigate('.pf-confirm');await p.waitForSelector('#ghbtn');assert(new URL(p.url()).pathname==='/login');
   console.log('PASS sign out all');assert.deepEqual(errors,[]);
  }catch(e){console.log('screen',new URL(p.url()).pathname,await p.evaluate(()=>[window.ME?.id,document.querySelector('#profiles')?.innerText.substr(0,300),document.querySelector('#side')?.className,document.querySelector('#profiles')?.open]).catch(()=>null));throw e;}
 }finally{await browser?.close();await f.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
