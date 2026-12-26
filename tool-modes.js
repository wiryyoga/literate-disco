'use strict';
const {plain}=require('./media');
const {stripJournal,stripFiles}=require('./chat-policy');
function mode(b,key){
  const field=key+'Mode';
  if(!Object.hasOwn(b,field))return b[key]?'on':'off'; // 4.8
  return ['auto','on','off'].includes(b[field])?b[field]:'off';
}
const {searchIntent}=require('./search-intent');
function prompt(messages,index=messages.findLastIndex(m=>m.role==='user')){
  const raw=plain(messages[index]?.content);
  const clean=stripJournal(raw);
  const body=/\[(?:Конец файла|End of file)\]/.test(clean)?stripFiles(clean).replace(/\[(?:Файл|File):[^\]]*\]/g,' '):clean.split(/\[(?:Файл|File):/)[0];
  return body.split(/\[(?:Файл|File):/)[0].replace(/```[\s\S]*?(?:```|$)/g,' ').trim();
}
function choose(b,messages,folderActive){
  const i=messages.findLastIndex(m=>m.role==='user');
  const input=prompt(messages,i),text=input.slice(-6000),webMode=mode(b,'web'),cloudMode=mode(b,'cloud');
  const continuing=Object.hasOwn(b,'continueFrom');
  let j=i-1;
  while(j>=0 && messages[j].role!=='user')j--;
  const search=searchIntent(input.replace(/`[^`\n]*`/g,' '),j<0?'':prompt(messages,j),
    continuing || (b.img && webMode==='auto') ? 'off' : webMode);
  const manualOnly=/в одном (?:html[- ]?)?файле|одним файлом|в предпросмотре|single (?:html )?file|без облака|не запускай|не выполняй|только (?:код|объясни)|^(?:как |объясни|что такое|how (?:to|do)|explain|what is)|\b(?:without cloud|do not run|code only)\b/i.test(text);
  const work=/собери exe|в архиве|в zip|папку с проектом|запусти|выполни|скомпилируй|собери (?:проект|приложение|игру|бинарник)|протестируй|установи зависим|распакуй|в облаке|в терминале|(?:в|дай|скинь) папк|архивом|(?:создай|сделай|исправь|проверь|открой|прочитай|сохрани|дай|покажи|отредактируй).{0,60}(?:файл|папк|скрипт|бота|\.py\b|\.cpp\b)|\.(?:exe|zip)\b|\b(?:run|execute|compile|unzip|terminal|build the project|install dependencies|in the cloud|as a zip|create a file|edit the file)\b/i.test(text);
  return {webMode,cloudMode,text,
    web:search.web,query:search.query,
    cloud:cloudMode==='on'||cloudMode==='auto'&&!continuing&&!folderActive&&!b.agent&&!b.img&&!manualOnly&&work};
}
module.exports={choose,mode,prompt};
