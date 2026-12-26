'use strict';
// Preloaded by existing API regression suites in their own isolated copies only.
const tg = require(process.cwd()+'/api/telegram.js');
tg.createTelegram = () => ({start(){},access:()=>({ok:true}),allowed:async()=>true,describe:()=>({ok:true,state:'yes'}),check:async()=>({ok:true,state:'yes'})});
