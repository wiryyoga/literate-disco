'use strict';
// UI integration, no provider or account. All requests intercepted locally.
const pp = require('puppeteer-core');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../public');
const profiles = [
  ['Desktop',1366,'X11; Linux x86_64'], ['Android',360,'Linux; Android 13; Pixel 7'],
  ['iPhone',390,'iPhone; CPU iPhone OS 17_0 like Mac OS X'], ['NoAPI',375,'Linux; Android 13']
];
async function check(browser, lang, [id,width,ua]) {
  const page = await browser.newPage(), mobile = width < 600, errors = [];
  const prefix = lang === 'en' ? '/en' : '';
  try {
    page.on('pageerror', e => errors.push(e.message));
    await page.setViewport({width,height:844,isMobile:mobile,hasTouch:mobile});
    await page.setUserAgent('Mozilla/5.0 ('+ua+') AppleWebKit/537.36 '+(id==='iPhone'?'Version/17.0 Mobile/15E148 Safari/604.1':'Chrome/131.0.0.0 Safari/537.36'));
    await page.setRequestInterception(true);
    page.on('request', r => {
      const url = new URL(r.url()), name = url.pathname;
      if (url.hostname !== 'localhost') return r.abort();
      if (name.startsWith('/api/')) {
        const mocks = {'/api/billing':null, '/api/models':[{id:'test',name:'Test'}], '/api/tts':{voices:[]}, '/api/chats':{chats:[],rev:0}};
        const body = name === '/api/chat' ? '{}\n{"fin":1}\n' : JSON.stringify(name in mocks ? mocks[name] : {});
        return r.respond({contentType:'application/json', body});
      }
      const file = path.resolve(root,'.'+name);
      if (!file.startsWith(root+'/') || !fs.existsSync(file) || !fs.statSync(file).isFile()) return r.respond({status:404});
      const types = {js:'application/javascript',html:'text/html',css:'text/css',woff2:'font/woff2',svg:'image/svg+xml'};
      return r.respond({contentType:types[name.split('.').pop()] || 'application/octet-stream',body:fs.readFileSync(file)});
    });
    await page.evaluateOnNewDocument(id => {
      window.runs = [];
      class MockSpeech {
        start(){ runs.push(this); }
        stop(){ this.stops = (this.stops||0)+1; }
        abort(){ this.aborted = true; }
        result(final,...texts){ this.onresult?.({resultIndex:0,results:texts.map(transcript=>Object.assign([{transcript}],{isFinal:final}))}); }
        end(error){ if(error)this.onerror?.({error});this.onend?.(); }
      }
      window.SpeechRecognition = id === 'Desktop' ? MockSpeech : undefined;
      window.webkitSpeechRecognition = id === 'NoAPI' ? undefined : MockSpeech;
    },id);
    await page.goto('http://localhost:'+(width+(lang==='en'?5000:0))+prefix+'/chat.html',{waitUntil:'domcontentloaded'});
    await page.waitForFunction(() => typeof micBeforeSend === 'function' && MODELS.length > 0, {timeout:5000});
    const press = selector => mobile ? page.tap(selector) : page.click(selector);
    const mic = () => press('#micBtn');
    await mic();
    if(id==='NoAPI') {
      assert.equal(await page.evaluate(()=>!rec && !MIC.on && document.activeElement===$('q')),true);
    } else {
      const config = await page.evaluate(()=>{
        const a = runs.at(-1); a.onspeechstart();
        return [a.lang.slice(0,2),a.continuous,getComputedStyle(document.querySelector('.mic-wave')).display];
      });
      assert.deepEqual(config,[lang,!mobile,'flex']);
      const edited = await page.evaluate(id=>{
        const a = runs.at(-1); a.result(false,'привет мир');
        $('q').value='Привет, мир!'; $('q').dispatchEvent(new Event('input',{bubbles:true}));
        if(id==='Android') a.result(true,'привет мир','привет мир сегодня');
        else a.result(true,'привет мир сегодня');
        a.end();return $('q').value;
      },id);
      assert.equal(edited,'Привет, мир! сегодня');
      await page.waitForFunction(()=>runs.length===2);
      await page.evaluate(()=>runs.at(-1).end('no-speech'));
      await page.waitForFunction(()=>runs.length===3, {timeout:2500});
      assert.equal(await page.evaluate(()=>{
        const a=runs.at(-1); a.result(true,'ещё слова'); a.end('network');return $('q').value;
      }),'Привет, мир! сегодня ещё слова');
      await mic();
      assert.equal(await page.evaluate(()=>{runs.at(-1).end('not-allowed');return !MIC.on && !rec;}),true);
      await page.evaluate(()=>{ $('q').value=''; $('q').dispatchEvent(new Event('input')); });
      await mic();
      await page.evaluate(()=>{ runs.at(-1).result(false,'Сделай кар'); });
      if(lang==='ru') await mic();
      if(!mobile) { await page.focus('#q'); await page.keyboard.press('Enter'); }
      else await press('#send');
      const sent = await page.evaluate(()=>{
        const a=runs.at(-1), late=a.onresult;
        if(!MIC.pending || cur()?.msgs.length) throw Error('sent before end or not queued');
        $('send').click();
        a.result(true,'Сделай картинку'); a.end();
        late({resultIndex:0,results:[[{transcript:'поздно'}]]});
        return [a.stops,cur()?.msgs.filter(m=>m.r==='u').map(m=>m.t),$('q').value,!!rec];
      });
      assert.deepEqual(sent,[1,['Сделай картинку'],'',false]);
    }
    assert.deepEqual(errors,[]);
    console.log('PASS',lang,id);
  } catch(e) { console.error('FAIL',lang,id,errors,e); process.exitCode=1; }
  finally { await page.close(); }
}
(async()=>{
  const args = process.env.CHROMIUM_SERVERLESS ? [...require('@sparticuz/chromium').args] : [];
  const b=await pp.launch({executablePath:process.env.CHROME_BIN,headless:true,args});
  try { for (const lang of ['ru','en']) for (const profile of profiles) await check(b,lang,profile); }
  finally { await b.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
