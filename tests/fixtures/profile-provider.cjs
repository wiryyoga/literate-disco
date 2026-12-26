'use strict';
const http=require('node:http');
const {copyApp,seed,startServer,rm}=require('../../test/helpers');
module.exports=async function fixture(){
  const dir=copyApp();
  const users=Array.from({length:5},(_,i)=>({id:'u'+(i+1),login:'user'+(i+1),name:['Александра','Alexandra, second profile','Пётр','Мария','Fifth'][i],created:'2026-12-01',github:String(i+1),ghLogin:'user'+(i+1),email:`user${i+1}@example.invalid`}));
  seed(dir,{users,sessions:{}});
  const fake=http.createServer(async(req,res)=>{
    const url=new URL(req.url,'http://localhost');
    const answer=obj=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(obj));};
    if(url.pathname==='/login/oauth/authorize'){
      const to=new URL(url.searchParams.get('redirect_uri'));
      to.searchParams.set('state',url.searchParams.get('state'));
      res.setHeader('Content-Type','text/html; charset=utf-8');
      return res.end('<!doctype html><title>Fixture</title>'+users.map((u,i)=>`<a style="padding:25px;display:block" id="choose${i+1}" href="${to}&code=${i+1}">${u.login}</a>`).join(''));
    }
    if(url.pathname==='/login/oauth/access_token'){
      let body='';for await(const chunk of req)body+=chunk;
      const id=new URLSearchParams(body).get('code');
      return answer({access_token:'test-'+id});
    }
    const n=Number(req.headers.authorization?.split('-').pop()),person=users[n-1];
    if(!person){res.writeHead(404);return res.end();}
    if(url.pathname==='/user/emails')return answer([{email:person.email,primary:true,verified:true}]);
    answer({id:n,login:person.login,name:person.name});
  });
  await new Promise(resolve=>fake.listen(0,'127.0.0.1',resolve));
  const url=`http://127.0.0.1:${fake.address().port}`;
  const start=()=>startServer(dir,{PROBE_MODELS:'off',AGENT_CHECK:'off',GITHUB_CLIENT_ID:'fixture',GITHUB_CLIENT_SECRET:'fixture-only',GITHUB_OAUTH_URL:url,GITHUB_API_URL:url});
  let srv=await start();
  return {dir,users,get srv(){return srv;},async restart(){await srv.stop();srv=await start();},async close(){await srv.stop();fake.close();rm(dir);}};
};
