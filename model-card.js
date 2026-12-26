'use strict';
const marks=require('./public/core/model-logos');
const {EFFORTS} = require('./reasoning');
const {createHash} = require('node:crypto');

// Public editorial data only. No credentials, router IDs, prompts, or client-supplied token counts.
function profile(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const result = {};
  if (x.logo != null && x.logo !== '' && x.logo !== 'auto') {
    if (!marks.valid(x.logo)) return null;
    result.logo=x.logo;
  }
  for (const [k,max] of Object.entries({developer:48,description:320,descriptionEn:320})) {
    if (x[k] == null || x[k] === '') continue;
    if (typeof x[k] !== 'string' || x[k].length > max) return null;
    if (x[k].trim()) result[k] = x[k].trim();
  }
  for (const k of ['intelligence','speed']) {
    if (x[k] == null || x[k] === '') continue;
    if (!Number.isInteger(x[k]) || x[k]<1 || x[k]>10) return null;
    result[k] = x[k];
  }
  if ('levels' in x) {
    if (!Array.isArray(x.levels) || !x.levels.length || x.levels.some(v=>!EFFORTS.includes(v))) return null;
    result.levels = EFFORTS.filter(v=>x.levels.includes(v));
  }
  if (x.useDefault===true) result.useDefault=true;
  if ('defaultLevel' in x) {
    if (!(result.levels || EFFORTS).includes(x.defaultLevel)) return null;
    result.defaultLevel=x.defaultLevel;
  }
  return result;
}
function settings(m) {
  const {levels=EFFORTS,defaultLevel,useDefault,...card} = profile(m.card) || {};
  // Auto preserves the provider's original behaviour even for old cards saved
  // with a hidden defaultLevel. Explicit levels are validated for every model.
  const effortDefault=m.think==='effort' ? defaultLevel || (levels.includes('medium')?'medium':levels[0]) : useDefault ? defaultLevel : undefined;
  return {card,efforts:levels,...(effortDefault?{effortDefault}:{}),...(m.think==='effort'?{}:{effortMode:m.think||'try'})};
}
const count = (...vs) => {
  for (let v of vs) {
    if (typeof v==='string' && /^\d+$/.test(v.trim())) v=Number(v);
    if (Number.isSafeInteger(v) && v>0) return v;
  }
  return null;
};
// Context window (input + output) is NOT the same as an input token limit.
function limits(x) {
  return {
    context:count(x.top_provider?.context_length,x.context_length,x.context_window,x.max_context_length,x.max_context_tokens,x.limits?.context_window),
    input:count(x.inputTokenLimit,x.max_input_tokens,x.input_token_limit,x.limits?.max_input_tokens),
    output:count(x.top_provider?.max_completion_tokens,x.outputTokenLimit,x.max_output_tokens,x.max_completion_tokens,x.output_token_limit,x.limits?.max_output_tokens)
  };
}
async function catalog(response) {
  if (!response.ok) { await response.body?.cancel(); throw Error('catalog unavailable'); }
  const parts=[]; let size=0;
  for await (const chunk of response.body) {
    if ((size+=chunk.length)>12*1024*1024) throw Error('catalog too large');
    parts.push(chunk);
  }
  const data=JSON.parse(Buffer.concat(parts).toString('utf8'));
  const rows=Array.isArray(data)?data:data.data || data.models;
  if (!Array.isArray(rows)) throw Error('unknown catalog');
  const byId=new Map();
  for (const row of rows) {
    if (!row || typeof row!=='object') continue;
    const key=row.id || row.model || row.name;
    if (typeof key !== 'string' || !key) continue;
    // Ambiguous provider IDs are not evidence of a specific limit.
    byId.set(key,byId.has(key)?null:limits(row));
  }
  return byId;
}
function reader(urlFor,now=Date.now) {
  const cache=new Map(); let active=0;
  return async m=>{
    const url=urlFor(m.baseUrl);
    const key=createHash('sha256').update(JSON.stringify([url,m.apiKey])).digest('hex');
    let slot=cache.get(key);
    if (!slot || slot.until<=now()) {
      if (active>=6) return {state:'unavailable'};
      if (cache.size>=64) cache.delete(cache.keys().next().value);
      active++;
      slot={until:Infinity};cache.set(key,slot);
      slot.promise=Promise.resolve().then(()=>fetch(url,{
        // Anonymous catalogs must not receive an empty Bearer credential.
        headers:{Accept:'application/json',...(m.apiKey ? {Authorization:'Bearer '+m.apiKey} : {})},
        redirect:'error',signal:AbortSignal.timeout(8000)
      })).then(catalog).then(map=>{
        slot.at=now();slot.until=slot.at+3600000;return map;
      }).catch(()=>{slot.until=now()+60000;return null;}).finally(()=>{active--;});
    }
    const map=await slot.promise;
    if (!map) return {state:'unavailable'};
    const id=String(m.modelId), row=map.has(id)?map.get(id):map.get(id.startsWith('models/')?id.slice(7):'models/'+id);
    if (!row || !Object.values(row).some(Boolean)) return {state:'unknown',at:slot.at};
    return {...row,state:'reported',at:slot.at};
  };
}
module.exports={profile,settings,limits,reader};
