'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Используем код чата, не копию алгоритма. Сеть и микрофон не нужны.
function setup(lang, ua = 'Android') {
  const code = fs.readFileSync(path.join(__dirname, '../public', lang === 'ru' ? '' : 'en', 'js/11-voice.js'), 'utf8');
  const runs = [], sent = [], notes = [], timers = new Map();
  let now = 10000, serial = 0;
  function advance(ms) {
    const end = now + ms;
    while (true) {
      const [next] = [...timers.values()].sort((a,b)=>a.at-b.at);
      if (!next || next.at > end) break;
      now = next.at; timers.delete(next.id); next.fn();
    }
    now = end;
  }
  class Speech {
    start(){ runs.push(this); }
    stop(){ this.stops = (this.stops || 0) + 1; }
    abort(){ this.aborted = true; }
    result(final,...words){ this.onresult?.({resultIndex:0, results:words.map(transcript=>Object.assign([{transcript}],{isFinal:final}))}); }
    end(){ this.onend?.(); }
    fail(error){ this.onerror?.({error}); this.end(); }
  }
  const q = new EventTarget(); q.value = ''; q.focus = ()=>{};
  const b = {classList:{toggle(){},remove(){},add(){}},dataset:{},setAttribute(){}};
  const env = {
    document:new EventTarget(), window:Object.assign(new EventTarget(),{SpeechRecognition:Speech}),
    navigator:{userAgent:ua,language:lang==='ru'?'en-US':'ru-RU'}, Event,
    S:{cur:'one',proj:null,model:'m'}, PEND:[], PICK:null, busyMap:new Map(),
    $:k=>k==='q'?q:b, stopSpeak(){}, toast:t=>notes.push(t), send:t=>sent.push(t),
    Date:{now:()=>now}, setTimeout(fn,ms){const id=++serial;timers.set(id,{fn,id,at:now+ms});return id;},
    clearTimeout(id){timers.delete(id);}
  };
  vm.createContext(env);
  vm.runInContext(code.slice(0,code.indexOf('let SPEAK_LOAD'))+'\nthis.state=MIC;',env);
  const edit = text=>{q.value=text;q.dispatchEvent(new Event('input'));};
  const press = ()=>{ if(!env.micBeforeSend(q.value)) sent.push(q.value); };
  env.toggleMic();
  return {env,runs,q,edit,press,notes,sent,advance,r:runs[0]};
}
for(const lang of ['ru','en']) {
  const check = (name,fn)=>test(lang+' · '+name,fn);
  check('final после остановки, двойной клик и запоздалый результат',()=>{
    const {env,r,q,press,sent}=setup(lang);
    assert.equal(r.lang, lang==='ru'?'ru-RU':'en-US'); assert.equal(r.continuous,false);
    const stale = r.onresult;
    r.result(false,'сделай кар'); env.micStop(false); press(); press();
    assert.equal(r.stops,1); assert.deepEqual(sent,[]);
    r.result(true,'сделай картинку'); assert.deepEqual(sent,[]); r.end();
    assert.deepEqual(sent,['сделай картинку']); q.value='новый текст';
    stale({resultIndex:0,results:[[{transcript:'старый текст'}]]}); assert.equal(q.value,'новый текст');
  });
  check('паузы, нормальная тишина и повтор фразы в следующем сеансе',()=>{
    const {runs,advance,env,q}=setup(lang);
    runs[0].result(true,'да'); runs[0].end(); advance(300);
    for(let i=0;i<5;i++){advance(4500);runs.at(-1).fail('no-speech');advance(500);}
    assert.equal(runs.length,7); runs.at(-1).result(true,'да'); assert.equal(q.value,'да да');
    runs.at(-1).end(); env.micStop(false); advance(5000); assert.equal(runs.length,7);
  });
  check('ручные правки, дополнение слова, накопительный Android и очистка',()=>{
    const {r,q,edit}=setup(lang);
    r.result(false,'привет мир'); edit('Привет, мир!'); r.result(false,'привет мир сегодня');
    assert.equal(q.value,'Привет, мир! сегодня');
    edit('Добрый день! сегодня'); r.result(false,'привет мир сегодня','привет мир сегодня вторник');
    assert.equal(q.value,'Добрый день! сегодня вторник');
    edit('');r.result(true,'привет мир сегодня вторник');assert.equal(q.value,'');
  });
  check('исправление начала не мешает браузеру закончить последнее слово',()=>{
    const {r,q,edit}=setup(lang,'X11'); assert.equal(r.continuous,true);
    r.result(false,'нарисуй кар'); edit('Сделай кар'); r.result(true,'нарисуй картинку','в лесу');
    assert.equal(q.value,'Сделай картинку в лесу');
  });
  check('таймер отменяет отправку и оставляет текст',()=>{
    const {r,q,press,advance,sent,env}=setup(lang);r.result(false,'стоп'); press();advance(3001);
    assert.equal(r.aborted,true); assert.deepEqual(sent,[]); assert.equal(q.value,'стоп');
    assert.equal(env.state.stopping,false);press();assert.deepEqual(sent,['стоп']);
  });
  check('отказ, сеть и отсутствие финального результата',()=>{
    for(const reason of ['not-allowed','network','audio-capture',null]){
      const {r,q,press,advance,sent,env,runs,notes}=setup(lang);
      r.result(false,'текст');press();if(reason)r.fail(reason);else r.end();advance(6000);
      assert.equal(env.state.on,false);assert.equal(q.value,'текст');assert.equal(runs.length,1);
      assert.deepEqual(sent,[]);assert.ok(notes.length>=2);
    }
  });
  check('не отправлять в другой чат, с другой моделью или после редактирования',()=>{
    for (const change of [x=>x.edit('исправление'),x=>x.env.S.cur='two',x=>x.env.S.model='other',x=>x.env.PEND.push({}),x=>x.env.busyMap.set('one',true),x=>x.env.micStop(true),x=>x.env.window.dispatchEvent(new Event('pagehide')),x=>{x.env.document.hidden=true;x.env.document.dispatchEvent(new Event('visibilitychange'));}]) {
      const x=setup(lang); x.r.result(false,'черновик'); x.press(); change(x);
      x.r.result(true,'готово'); x.r.end(); x.advance(6000); assert.deepEqual(x.sent,[]); assert.equal(x.env.state.pending,null);
    }
  });
  check('предохранитель при мгновенном завершении браузером',()=>{
    const {runs,advance,env}=setup(lang);for(let i=0;i<3;i++){runs.at(-1).end();advance(600);}
    assert.equal(env.state.on,false);assert.equal(runs.length,3);
  });
}
