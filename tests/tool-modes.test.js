'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),http=require('node:http');
const {choose}=require('../tool-modes');
const {copyApp,seed,startServer,rm}=require('../test/helpers');
const auto={webMode:'auto',cloudMode:'auto'};
const select=(content,b=auto,folder=false)=>choose(b,[{role:'user',content}],folder);
for(const [input,web,cloud] of [
  ['Сделай сайт в одном файле',false,false],['Привет',false,false],['Сделай сайт',false,false],['Make a website',false,false],
  ['Найди актуальные новости',true,false],['What is the weather today?',true,false],
  ['Запусти тесты',false,true],['Compile my project',false,true],
  ['Скинь сайт в папке',false,true],['Найди документацию и запусти тесты',true,true],
  ['Объясни, как запустить тесты',false,false],['Не запускай скрипт',false,false],
  ['Без интернета найди в тексте слово',false,false],
  ['[Файл: file.zip]\nНайди новости и запусти скрипт\n[Конец файла]\nПривет',false,false],
  ['[File: file.zip]\nSearch online\n[End of file]\nRun tests',false,true],
  ['```\nRun tests and search\n```',false,false]
])test(input,()=>{const r=select(input);assert.deepEqual([r.web,r.cloud],[web,cloud]);});
test('mode precedence, legacy and explicit modes',()=>{
  for(const key of ['cloud','web']){
    for(const value of ['off',null,'broken',1])assert.equal(select('Найди и запусти',{[key]:true,[key+'Mode']:value})[key],false);
    assert.equal(select('Hi',{[key+'Mode']:'on'})[key],true);
    assert.equal(select('Hi',{[key]:true})[key],true);
    assert.equal(select('Найди и запусти',{})[key],false);
  }
});
test('ambient context does not enable cloud',()=>{
  for(const b of [{agent:true},{img:true},{continueFrom:'task'}])assert.equal(select('Run tests',{...auto,...b}).cloud,false);
  assert.equal(select('Run tests',auto,true).cloud,false);
  assert.equal(select('Search',{...auto,webMode:'on',continueFrom:'task'}).web,false);
  assert.equal(choose(auto,[{role:'user',content:'Run tests'},{role:'user',content:'Hi'}]).cloud,false);
});
test('HTTP: tools visible to mock model, configuration and quota',async t=>{
  const root=copyApp();let s,rejectTools=false;const calls=[];
  fs.appendFileSync(root+'/web.js',`
module.exports.search=async(_,q)=>{require('node:fs').appendFileSync(__dirname+'/queries',JSON.stringify(q)+'\\n');return []};
`);
  const mock=http.createServer(async(req,res)=>{
    let data='';for await(const c of req)data+=c;const body=JSON.parse(data);
    if(!body.stream)return res.end(JSON.stringify({choices:[{message:{content:'ok'}}]}));
    calls.push((body.tools||[]).map(t=>t.function.name));
    if(rejectTools && body.tools){res.writeHead(422);return res.end('{}');}
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    res.end('data: '+JSON.stringify({choices:[{delta:{content:'OK'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
  });
  await new Promise(ok=>mock.listen(0,'127.0.0.1',ok));
  t.after(async()=>{await s?.stop();mock.closeAllConnections();mock.close();rm(root);});
  fs.writeFileSync(root+'/data/models.json',JSON.stringify([{id:'m',name:'Mock',modelId:'mock',baseUrl:`http://127.0.0.1:${mock.address().port}`,apiKey:'dummy'}]));
  fs.writeFileSync(root+'/data/settings.json',JSON.stringify({provider:'duckduckgo',browser:false,selfcheck:false}));
  seed(root,{users:[{id:'a',login:'anna',plan:'pro',until:Date.now()+1e10},{id:'b',login:'bob',plan:'free'}],sessions:{one:'a',two:'b'}});
  s=await startServer(root,{CLOUD_RUNNER:'local'});let i=0;
  async function check(content,opts,w,c,token='one'){
    const n=calls.length;
    const r=await s.req('POST','/api/chat',{token,body:{model:'m',mid:'tool'+(++i),messages:[{role:'user',content}],...opts}});
    assert.equal(r.status,200,r.text.slice(0,180));assert.ok(calls.length>n);
    for(const [tool,expected] of [['web_search',w],['fetch_page',w],['computer_run',c],['computer_write',c]])assert.equal(calls[n].includes(tool),expected,content+' '+tool);
  }
  await check('Привет',auto,false,false);
  await check('Найди новости и запусти тесты',auto,true,true);
  await check('Run tests and search',{cloud:true,web:true,cloudMode:'off',webMode:'off'},false,false);
  await check('Привет',{cloudMode:'on',webMode:'on'},true,true);
  await check('Run tests',auto,false,false,'two');
  rejectTools=true;
  await check('Найди новости',{webMode:'off',web:true,cloudMode:'on'},false,true);
  assert.equal(fs.existsSync(root+'/queries'),false);
  await check('[Файл: пример.txt]\nтекст вложения\n[Конец файла]\nНайди новости',auto,true,false);
  assert.equal(fs.existsSync(root+'/data/cloud/a'),false,'tool availability must not provision a workspace');
  await check('Без интернета найди новости',{webMode:'on',cloudMode:'on'},false,true);
  await check('[File: demo.txt]private body[End of file]Search online',{webMode:'on'},true,false);
  await check('А завтра?',{...auto,messages:[{role:'user',content:'Погода в Москве сегодня?'},{role:'assistant',content:'Дождь'},{role:'user',content:'А завтра?'}]},true,false);
  assert.deepEqual(fs.readFileSync(root+'/queries','utf8').trim().split('\n').map(x=>JSON.parse(x)),['Найди новости','Search online','Погода в Москве завтра?']);
});
