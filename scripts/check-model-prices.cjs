'use strict';
// Exercise the real panel against a disposable local server; no live credentials or models.
const pp=require('puppeteer-core'),assert=require('node:assert/strict'),fs=require('node:fs');
const {copyApp,seed,startServer,rm}=require('../test/helpers');
async function check(browser,weekly){
 const dir=copyApp();let app,p;
 try {
  seed(dir);
  fs.writeFileSync(dir+'/data/models.json',JSON.stringify([{id:'111111111111',name:'Example',modelId:'example',weight:3,messageCost:3,baseUrl:'http://127.0.0.1:1/v1',apiKey:'dummy-test-only',plans:['free','pro']} ]));
  app=await startServer(dir,{PROBE_MODELS:'off',AGENT_CHECK:'off',PREMIER_WEEKLY_LIMITS:weekly?'1':'0'});
  p=await browser.newPage();p.setDefaultTimeout(12000);
  const errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.setRequestInterception(true);p.on('request',r=>r.url().startsWith(app.base+'/')||r.url().startsWith('data:')?r.continue():r.abort());
  await p.setViewport({width:weekly?390:1366,height:860});
  await p.goto(app.base+'/panelp#models',{waitUntil:'domcontentloaded'});
  await p.waitForSelector('#pw',{visible:true});await p.type('#pw','Test-Admin-Pass-2026');await p.keyboard.press('Enter');
  const field=weekly?'messageCost':'weight', sel=`#mlist [data-mweight][name="${field}"]`;
  await p.waitForSelector(sel,{visible:true});assert.equal(await p.$eval(sel,x=>x.value),'3');
  assert.equal(await p.$$eval('[name=modelTier], [data-mtier], [data-mbadge]',els=>els.length),0);
  for(const price of [0,weekly?4:2.5]){
   const response=p.waitForResponse(r=>r.url().endsWith('/api/admin/models/111111111111') && r.request().method()==='PATCH');
   await p.focus(sel);await p.keyboard.down('Control');await p.keyboard.press('a');await p.keyboard.up('Control');await p.keyboard.type(String(price));await p.keyboard.press('Tab');
   const r=await response;assert.equal(r.status(),200);assert.equal((await r.json())[field],price);
   await p.reload({waitUntil:'domcontentloaded'});await p.waitForSelector(sel,{visible:true});assert.equal(await p.$eval(sel,x=>x.value),String(price));
   const catalog=(await app.req('GET','/api/models',{token:'tok1'})).json;
   assert.equal(catalog[0].free,!price);assert.equal(catalog[0].modelTier,undefined);
  }
  assert.deepEqual(errors,[]);console.log('PASS admin price including zero, reload and catalog:',field);
 } finally {await p?.close();await app?.stop();rm(dir);}
}
(async()=>{const b=await pp.launch({executablePath:process.env.CHROME_BIN,headless:true,args:process.env.CHROMIUM_SERVERLESS?[...require('@sparticuz/chromium').args]:[]});try{for(const w of [false,true])await check(b,w);}finally{await b.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
