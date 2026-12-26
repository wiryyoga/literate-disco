'use strict';
// A permission decision, not a network request. Only plain user text enters here.
const deny = /без (?:доступа к |использования )?(?:интернет|поиска|сети|гугла|выхода в интернет)|не (?:ищи|гугли|ищите|используйте интернет|загугливай|выходи в сеть|пользуйся интернетом|(?:используй|включай|подключай) (?:веб[- ]?)?(?:интернет|поиск|сеть|браузер))|только по (?:тексту|файлу)|\b(?:offline|no (?:web|internet|search|browsing)|without (?:using )?(?:the )?(?:web|search|internet|browsing)|(?:do not|don't|never) (?:search|browse|google|use (?:the )?(?:web|internet|search)))\b/i;
const explicit = /(?:найди|проверь|ищи|посмотри|поищи).{0,65}(?:в интернете|в сети|онлайн|на сайте)|загугли|поищи в гугле|\b(?:search (?:the )?web|look up|search online|browse the web|google it)\b/i;
const local = /(?:найди|поищи|проверь|ищи).{0,55}(?:ошибк|баг|файл |строку |слово |опечатк|в (?:этом |моём |данном )?(?:файле|тексте|коде|проекте|папке|списке|таблице|архиве)|корень|производн|интеграл|площадь|значение выражения)|(?:найди|поищи)\s+\d|\b(?:find|search|check)\b.{0,55}\b(?:bugs?|errors?|typos?|code|file|folder|text|project|derivative|integral)\b/i;
const creative = /^(?:(?:пожалуйста|please)[, ]+)?(?:напиши|придумай|создай|сделай|нарисуй|переведи|перепиши|исправь|сочини|разработай|write|create|make|design|translate|rewrite|draw|build)(?:\s|:)/i;
const demand = /(?:найди|поищи|проверь в сети|с актуальн|с реальными|свежие данные|\b(?:search for|find|real[- ]time data|live prices)\b)/i;
const info = /новост[ияе]|курс (?:валют|доллара|евро|рубля|биткоина|btc|usd|eur)|погод[ауы]|прогноз погоды|расписани[ея]|котировк|сколько (?:он[ао]? |они )?(?:сейчас |сегодня )?сто(?:ит|ят)|сто(?:ит|ят) (?:сейчас|сегодня)|(?:сравни|узнай|покажи|какая|какие|текущ\S*|актуальн\S*) цен[ауые]|цен[аы] (?:на |сегодня|сейчас)|(?:последн|новейш|свеж|текущ|актуальн)\S* (?:стабильн\S* )?(?:верси|релиз|данн|документац|информац|событи|результат|обновлен|тариф)|кто (?:сейчас|сегодня)|что (?:произошло|случилось) (?:сегодня|вчера)|\b(?:latest|weather|news|exchange rates?|current (?:prices?|version|events)|compare prices|price of|how much (?:is|does|do|are)|timetable|flight schedule|who is (?:currently|the current))\b/i;
const conceptual = /^(?:что такое|объясни|как работает|расскажи про|what is|explain|how does) .*(?:погод|новост|поиск|курс валют|\b(?:weather|news|search|exchange rate)\b)/i;
const dated = /сегодня|вчера|завтра|сейчас|актуальн|последн|\b(?:now|today|tomorrow|yesterday|latest|current)\b/i;
const normalize = s=>s.replace(/\s+/g,' ').replace(/’/g,"'").trim();
function direct(s){
  if(explicit.test(s))return true;
  if(local.test(s)||creative.test(s)&&!demand.test(s))return false;
  if(conceptual.test(s)&&!dated.test(s)&&!/weather in |погода в /i.test(s))return false;
  return /https?:\/\/|(?:^|\s)(?:найди|поищи|загугли)(?=\s|$)|^(?:search|browse|google)(?:\s|$)|\bfind (?:the )?(?:official|documentation|sources)\b/i.test(s)||info.test(s);
}
// Restrict elliptical follow-ups to one adjacent user turn. Never concatenate
// arbitrary conversation history into a query sent to the fallback provider.
function followUp(s,prev){
  if(!prev||prev.length>140||deny.test(prev))return '';
  const product=prev.match(/^(?:расскажи про |что такое |tell me about |what is |сколько стоит |how much is )([a-zа-яё0-9.+-]+(?: [a-zа-яё0-9.+-]+){0,4})[?!]*$/i);
  if(product&&/^(?:а )?сколько (?:он[ао]? |они )?(?:сейчас )?сто(?:ит|ят)(?: сейчас)?[?!.]*$/i.test(s))return 'цена '+product[1]+' сейчас';
  if(product&&/^how much (?:does it cost|is it)(?: now)?[?!.]*$/i.test(s))return 'current price of '+product[1];
  if(!direct(prev))return '';
  const m=prev.match(/^(?:какая |покажи |узнай |what is the )?(погода в [а-яё -]{2,45}?|weather in [a-z -]{2,45}?)(?: (?:сегодня|завтра|сейчас|today|tomorrow|now))?[?!.]*$/i);
  if(m&&/^(?:а |and |what about )?(?:завтра|послезавтра|сегодня|на выходных|tomorrow|today|this weekend)[?!.]*$/i.test(s))return m[1]+' '+s.replace(/^(?:а |and |what about )/i,'');
  if(m&&/^(?:а в |and in |what about )[а-яёa-z -]{2,35}\?$/i.test(s))return (/weather/i.test(m[1])?'weather ':'погода ')+s.replace(/^(?:а |and |what about )/i,'');
  const topic=prev.match(/^(?:сколько (?:сейчас )?стоит |цена на |price of |how much is |(?:какая )?последняя версия |latest version of )([\p{L}\d.+ -]{1,55})[?!.]*$/iu);
  if(topic&&/^(?:а )?(?:сейчас|сегодня|вчера|в рублях|в долларах|в евро|в россии|в сша|and now|in usd|in euros|what about now)[?!.]*$/i.test(s))return prev.replace(/[?!.]+$/,'')+' '+s;
  return '';
}
function searchIntent(text,previous,mode){
  const s=normalize(text),prev=normalize(previous);
  if(mode==='off'||deny.test(s))return {web:false,query:''};
  const context=s.length<=100 ? followUp(s,prev) : '';
  const web=mode==='on'||!!context||direct(s);
  return {web,query:web?(context||s).slice(0,300):''};
}
module.exports={searchIntent};
