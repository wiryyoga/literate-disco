'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const logos = require('../public/core/model-logos');
const {profile, settings} = require('../model-card');
const read = file => fs.readFileSync(path.join(__dirname, '../public', file), 'utf8');
const examples = {
  openai:'gpt-6.3-astra', claude:'claude-opus-5-5', gemini:'gemini-3-pro', deepseek:'deepseek-v4.1-flash-1214',
  qwen:'qwen4-35b-a3b', kimi:'kimi-k2.5', zai:'GLM-5.3-Flash', grok:'grok-4-fast', mistral:'codestral-latest',
  meta:'Llama-3.3-70B', gemma:'gemma-3-27b-it', minimax:'MiniMax-M2.5', perplexity:'sonar-reasoning-pro',
  nvidia:'llama-3.1-nemotron-70b', yi:'Yi-1.5', doubao:'doubao-seed-1-6', hunyuan:'Hunyuan-A13B',
  yandex:'YandexGPT-5', cohere:'command-r-plus', stepfun:'step-3.5-flash', xiaomimimo:'MiMo-V2-Flash',
  baidu:'ERNIE-4.5', baichuan:'Baichuan2', longcat:'LongCat-Flash', bytedance:'Seed-OSS-36B', ai21:'Jamba-1.5',
  arcee:'Trinity-Large', aws:'amazon.nova-pro-v1:0', ibm:'granite-3.3', lg:'EXAONE-3.5', microsoft:'Phi-4-mini',
  upstage:'solar-pro', reka:'reka-edge', flux:'FLUX.1-dev', stability:'stable-diffusion-xl', midjourney:'midjourney-v7',
  ideogram:'ideogram-v3', recraft:'recraft-v3', kling:'kling-v1', runway:'runway-gen-4', suno:'suno-v4', premier:'My own model'
};

test('all 41 families and the fallback resolve identically on the server and client', () => {
  const ctx = vm.createContext({});
  vm.runInContext(read('core/model-logos.js'),ctx);
  assert.equal(Object.keys(examples).length,42);
  assert.deepEqual(Object.keys(logos.labels).sort(),Object.keys(examples).sort());
  for(const [key,id] of Object.entries(examples)) {
    for (const lib of [logos,ctx.PremierLogos]) {
      assert.equal(lib.resolve({modelId:'route/'+id,name:'Assistant'}),key,id);
      assert.equal(lib.resolve({name:id}),key,id);
      assert.equal(lib.resolve({name:lib.labels[key]}),key,key);
    }
  }
});

test('compact names, localized labels and future versions', () => {
  for(const [key,variants] of Object.entries({
    kimi:['KimiK2.5','Кими 7','moonshotai/kimi-k99:free','Ｋｉｍｉ－Ｋ４'],
    deepseek:['DeepSeekV4.1','DeepSeekR1','DeepSeek-R1-Distill-Qwen-32B','Дипсик 8'],
    qwen:['QWEN4_35B_A3B','Qwen3VL','qwq-32b'], claude:['Клод 9','ClaudeSonnet5','us.anthropic.claude-3-haiku'],
    openai:['o1','o3-mini','o4-mini','ChatGPT4o','gpt–12.5'], minimax:['MiniMaxM2.5'], grok:['GrokCodeFast'],
    zai:['ChatGLM3','z-ai/glm-7'], mistral:['Mixtral-8x7B','Devstral'], gemini:['GeminiFlash','Джемини 8']
  })) for(const name of variants) assert.equal(logos.resolve({name}),key,name);
});

test('model ID before display name; routing prefixes, developer and unknown names', () => {
  assert.equal(logos.resolve({modelId:'openai/moonshotai/kimi-k2.5:free',name:'GPT'}),'kimi');
  assert.equal(logos.resolve({modelId:'google/gemma-3-27b-it',name:'Gemini'}),'gemma');
  assert.equal(logos.resolve({modelId:'openai/private-id',name:'Claude Sonnet'}),'claude');
  assert.equal(logos.resolve({modelId:'route/custom',card:{developer:'Anthropic'}}),'claude');
  for(const name of ['Skimitar','Grokker','KiMimic','Helix','Alpha','Philosophy','Project Aurora',''])assert.equal(logos.resolve({name}),'premier',name);
});

test('manual override and return to automatic leave pricing and effort metadata alone', () => {
  const original={developer:'Moonshot',speed:7,levels:['high'],defaultLevel:'high'};
  for(const logo of [...Object.keys(logos.labels),'','auto']) {
    const card=profile({...original,logo});
    const m={modelId:'moonshotai/kimi-k2.5',name:'Work',card,think:'effort'};
    assert.equal(logos.resolve(m),logos.valid(logo)?logo:'kimi');
    assert.equal(settings(m).effortDefault,'high');
    assert.deepEqual(settings(m).efforts,['high']);
    assert.deepEqual(card,logos.valid(logo)?{...original,logo}:original);
  }
  assert.equal(logos.resolve({logo:'zai',card:{logo:'premier'}}),'premier');
});

test('only catalogue keys can be stored or rendered; saved answers keep the original mark', () => {
  for(const logo of ['bogus','constructor','__proto__','https://example.org/logo.svg','a" b="c',{},[]]) {
    assert.equal(profile({logo}),null);
    assert.equal(logos.html({logo}),logos.html({logo:'premier'}));
  }
  const models=[{name:'My model',logo:'kimi'}];
  assert.equal(logos.answer({m:'My model'},models),logos.html({logo:'kimi'}));
  assert.equal(logos.answer({m:'My model',brandKey:'zai'},models),logos.html({logo:'zai'}));
  assert.equal(logos.answer({m:'Gemini Pro',brandKey:'unknown'},[]),logos.html({logo:'gemini'}));
});

test('every logo has a distinct embedded SVG mask; RU and EN pages include the shared library', () => {
  const css=read('core/core-logos.css');
  const masks=[...css.matchAll(/\.pml\[data-logo="([\w-]+)"\]\{--_mask:url\("data:image\/svg\+xml,([^"]+)"\)\}/g)];
  assert.deepEqual(masks.map(m=>m[1]).sort(),Object.keys(examples).sort());
  assert.equal(new Set(masks.map(m=>m[2])).size,masks.length);
  for(const [,key,body] of masks){
    const svg=decodeURIComponent(body);
    assert.match(svg,/^<svg [^>]*viewBox="0 0 24 24"[^>]*><(?:path|ellipse) .+<\/svg>$/,key);
    assert.doesNotMatch(svg,/href=|<image|<script/i);
  }
  for(const page of ['chat','en/chat','developers','en/developers','panel','status']) {
    const html=read(page+'.html');
    assert.equal(html.split('/core/model-logos.js?v=').length,2,page);
    assert.equal(html.split('/core/core-logos.css?v=').length,2,page);
  }
});

test('local server: create Kimi, bulk import, override, restart, restore auto',async t=>{
  const {copyApp,seed,startServer,rm}=require('../test/helpers');
  const dir=copyApp();seed(dir);
  let app,headers;
  t.after(async()=>{if(app)await app.stop();rm(dir);});
  async function boot(){
    app=await startServer(dir,{PROBE_MODELS:'off',AGENT_CHECK:'off',CLOUD_RUNNER:'off'});
    const login=await app.req('POST','/api/admin/login',{body:{password:'Test-Admin-Pass-2026'}});
    assert.equal(login.status,200);headers={Authorization:'Bearer '+login.json.token};
  }
  const admin=(method,suffix,body)=>app.req(method,'/api/admin/models'+suffix,{headers,body});
  async function catalog(){
    const res=await app.req('GET','/api/models',{token:'tok1'});assert.equal(res.status,200);
    assert.doesNotMatch(res.text,/private-route|test-only-value|moonshotai|hidden-id/);
    return Object.fromEntries(res.json.map(m=>[m.name,m.logo]));
  }
  await boot();
  const provider={baseUrl:'http://127.0.0.1:1/v1',apiKey:'test-only-value'};
  const created=await admin('POST','',{...provider,name:'Assistant',modelId:'moonshotai/kimi-k2.5-hidden-id'});
  assert.equal(created.status,200);const path='/'+created.json.id;
  assert.deepEqual(await catalog(),{Assistant:'kimi'});
  const bulk=await admin('POST','/bulk',{...provider,models:[{name:'One',modelId:'private-route/claude-5'},{name:'Two',modelId:'private-route/DeepSeekV4.1'},{name:'Other',modelId:'hidden-id'}]});
  assert.equal(bulk.status,200);assert.equal(bulk.json.added,3);
  assert.deepEqual(await catalog(),{Assistant:'kimi',One:'claude',Two:'deepseek',Other:'premier'});
  const change=logo=>admin('PATCH',path,{card:{logo}});
  assert.equal((await change('outside-catalogue')).status,400);
  assert.equal((await change('gemini')).status,200);
  await app.stop();app=null;await boot();
  assert.equal((await catalog()).Assistant,'gemini');
  assert.equal((await change('auto')).status,200);
  assert.equal((await catalog()).Assistant,'kimi');
});


test('Prism: all families get a local two-tone tile, including the fallback', () => {
  const css=read('core/core-logos.css');
  const rows=[...css.matchAll(/\.pml\[data-logo="([\w-]+)"\]\{--_ink:(#[a-f0-9]{6});--_spark:(#[a-f0-9]{6});--_pad:(\d+)%\}/g)];
  assert.deepEqual(rows.map(row=>row[1]).sort(),Object.keys(logos.labels).sort());
  assert.equal(new Set(rows.map(row=>row[2])).size,rows.length);
  for(const [,key,bg,light,pad] of rows){
    assert.notEqual(bg,light,key); assert.ok(+pad>=8 && +pad<=20,key);
  }
  assert.match(css,/data:image\/png;base64,/);
  assert.doesNotMatch(css,/url\(["']?https?:/);
  assert.match(css,/forced-colors:active/);
});
