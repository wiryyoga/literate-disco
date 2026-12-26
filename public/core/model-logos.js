/* Shared by Node and the RU/EN clients. The provider ID stays on the server. */
(function(root, build){
  'use strict';
  const api=build();
  if(typeof module==='object' && module.exports) module.exports=api;
  else root.PremierLogos=api;
})(globalThis,function(){
  'use strict';
  // Test the most specific family first. A routing prefix is not a model name.
  const families=[
    ['yandex','YandexGPT','yandex(?:[ -]?gpt)?|яндекс(?:gpt)?|ya-gpt'],
    ['nvidia','NVIDIA · Nemotron','nemotron|nvidia'],
    ['deepseek','DeepSeek','deep[ -]?seek(?:[vr](?=[0-9])|coder|chat|reasoner)?|дипсик'],
    ['perplexity','Perplexity · Sonar','perplexity|pplx|sonar'],
    ['kimi','Kimi · Moonshot','kimi(?:k(?=[0-9])|thinking|coder)?|moonshot(?:ai)?|кими'],
    ['claude','Claude','claude(?:code|opus|sonnet|haiku)?|anthropic|клод'],
    ['gemma','Gemma','(?:pal[i]?|code|shield|med|tx|recurrent|embedding)?gemma|гемма'],
    ['gemini','Gemini','gemini(?:pro|flash|ultra)?|джемини|джеминай'],
    ['qwen','Qwen','qwen(?:[0-9.]+)?(?:vl|coder|chat|plus|max|next)?|qwq|qvq|tongyi|квен'],
    ['zai','GLM · Z.ai','(?:chat|code|auto|agent)?glm(?:v|z(?=[0-9]))?|zhipu(?:ai)?|z[. -]?ai'],
    ['grok','Grok · xAI','grok(?:code(?:fast)?)?|x[. -]?ai|грок'],
    ['mistral','Mistral · Codestral','mistral|mixtral|codestral|pixtral|devstral|magistral|voxtral|mistralai|ministral|mistralnemo|мистраль'],
    ['minimax','MiniMax','mini[ -]?max(?:ai|m(?=[0-9]))?|abab'],
    ['doubao','Doubao','doubao|豆包'],
    ['hunyuan','Tencent · Hunyuan','hun[ -]?yuan|tencent|混元'],
    ['yi','Yi · 01.AI','yi|01[. -]?ai'],
    ['cohere','Cohere · Command','cohere(?:forai)?|command(?:[ -]?(?:r|a))?|aya'],
    ['stepfun','StepFun','stepfun(?:ai)?|step(?=[ -]?[0-9])'],
    ['xiaomimimo','Xiaomi · MiMo','mimo|ми́?мо|xiaomi(?:mimo)?'],
    ['baidu','Baidu · ERNIE','baidu|ernie'],
    ['baichuan','Baichuan','bai[ -]?chuan'],
    ['longcat','LongCat','long[ -]?cat|meituan'],
    ['bytedance','ByteDance · Seed','bytedance|seed[ -]?(?:oss|coder|vl)|seedance|seedream'],
    ['ai21','AI21 · Jamba','ai21(?:labs)?|jamba'],
    ['arcee','Arcee · Trinity','arcee(?:[ -]?ai)?|trinity'],
    ['aws','Amazon · Nova','amazon(?:[. -]nova)?|aws|nova[ -](?:lite|micro|pro|premier|[0-9]+)'],
    ['ibm','IBM · Granite','granite|ibm'],
    ['lg','LG · EXAONE','exaone|lgeai'],
    ['microsoft','Microsoft · Phi','phi|mai[ -]?[0-9]+'],
    ['upstage','Upstage · Solar','upstage|solar'],
    ['reka','Reka','reka(?:ai)?'],
    ['flux','FLUX','flux|black[ -]?forest[ -]?labs'],
    ['stability','Stability AI','stability(?:ai)?|stable[ -]?diffusion|sdxl'],
    ['midjourney','Midjourney','mid[ -]?journey'],
    ['ideogram','Ideogram','ideogram'],
    ['recraft','Recraft','recraft'],
    ['kling','Kling','kling(?:ai)?'],
    ['runway','Runway','runway(?:ml)?'],
    ['suno','Suno','suno'],
    ['meta','Meta · Llama','(?:meta[ -]?)?llama|codellama|llama[ -]?guard|meta[ -]?ai|лама'],
    ['openai','OpenAI · GPT','(?:chat[ -]?)?gpt(?:oss|[0-9.]+[a-z]?)?|o[134](?:mini)?|open[ -]?ai|codex|dall[ -]?e|sora|whisper|чатгпт|гпт']
  ];
  const rules=families.map(([key,,pattern])=>[key,new RegExp('(?:^|[^a-zа-я0-9])(?:'+pattern+')(?=$|[^a-zа-я])','iu')]);
  const vendors=new Map([['google','gemini'],['meta','meta'],['microsoft','microsoft'],['alibaba','qwen'],['amazon','aws'],['nova','aws'],['sonnet','claude'],['opus','claude'],['haiku','claude']]);
  const labels=Object.freeze(Object.fromEntries([...families.map(([key,name])=>[key,name]),['premier','Premier']]));
  const valid=key=>typeof key==='string' && Object.hasOwn(labels,key);
  const normalize=value=>typeof value==='string'?value.slice(0,1024).normalize('NFKC').toLowerCase().replace(/[_‐‑–—]/g,'-').trim():'';
  function identify(value){
    const text=normalize(value);if(!text)return '';
    for(const [key,re] of rules)if(re.test(text))return key;
    return '';
  }
  function resolve(m){
    if(!m)return 'premier';
    if(valid(m.card?.logo))return m.card.logo;
    if(valid(m.logo))return m.logo;
    const parts=normalize(m.modelId).split(/[/:]/).filter(Boolean);
    const name=normalize(m.name), dev=normalize(m.card?.developer);
    for(let i=parts.length-1;i>=0;i--){
      const key=identify(parts[i]);
      if(key && (i===parts.length-1 || !/^(openai|anthropic|microsoft|aws|nvidia|azure|amazon)$/.test(parts[i])))return key;
    }
    return identify(name)||identify(dev)||vendors.get(dev)||vendors.get(name)||
      parts.slice().reverse().map(x=>vendors.get(x)||identify(x)).find(Boolean)||'premier';
  }
  // Only keys from the closed catalogue are ever used in markup.
  function html(m){return `<span class="pml" aria-hidden="true" data-logo="${resolve(m)}"></span>`;}
  function node(m){const el=document.createElement('span');el.className='pml';el.setAttribute('aria-hidden','true');el.dataset.logo=resolve(m);return el;}
  function paint(host,m){if(!host)return;const key=resolve(m);if(host.firstElementChild?.dataset.logo!==key)host.replaceChildren(node({logo:key}));}
  function answer(msg,models){return html(valid(msg.brandKey)?{logo:msg.brandKey}:models.find(x=>x.name===msg.m)||{name:msg.m});}
  return Object.freeze({labels,valid,resolve,html,node,paint,answer});
});
