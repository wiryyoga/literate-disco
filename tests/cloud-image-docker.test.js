'use strict';
// Use a dedicated Linux Docker daemon, never a production host. No CLI substitutions.
const test = require('node:test');
const assert = require('node:assert/strict');
const {spawnSync,execFileSync} = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const nonce = require('node:crypto').randomBytes(8).toString('hex');
const {copyApp,rm} = require('../test/helpers');
const {loadCloud} = require('./stage3-util');
const enabled = process.env.PREMIER_IMAGE_TEST === '1';
const cli = spawnSync('docker',['--version']).status === 0;
const tag = 'premier-image-test-'+nonce+':current';
function configure(t,offline) {
  const dir=copyApp(), saved={...process.env};
  Object.assign(process.env,{CLOUD_RUNNER:'docker',CLOUD_IMAGE:tag,CLOUD_NETWORK:'none',CLOUD_MIN_FREE_MB:'1',CLOUD_WATCH_SEC:'3600'});
  if (offline) {
    delete process.env.DOCKER_CONTEXT;
    process.env.DOCKER_HOST='unix://'+path.join(dir,'absent.sock');
  }
  t.after(()=>{for(const k of Object.keys(process.env)) if(!(k in saved)) delete process.env[k]; Object.assign(process.env,saved);rm(dir);});
  return dir;
}
test('Docker CLI: disconnected daemon keeps the unavailable diagnostic',{skip:!cli&&!enabled?'Docker CLI required':false},async t=>{
  const dir=configure(t,true);
  const probe=spawnSync('docker',['image','inspect',tag,'--format','{{.Id}}'],{encoding:'utf8',timeout:10000});
  assert.ok(probe.status>0, 'expected a nonzero Docker CLI exit status');
  const c=loadCloud(t,dir), result=await c.check();
  assert.equal(result.ok,false);assert.equal(c.ready(),false);assert.equal(result.buildKit,false);
  assert.equal(result.error,'Docker недоступен: '+probe.stderr.trim().split('\n')[0]);
});
test('real Docker: scratch labels, tag changes and live container identity',{skip:enabled?false:'PREMIER_IMAGE_TEST=1 on dedicated Linux Docker host'},async t=>{
  const dir=configure(t,false),ctx=fs.mkdtempSync(path.join(os.tmpdir(),'image-fixture-'));
  const uid='fixture-'+nonce, name='premier-pc-'+uid;
  const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8',timeout:90000}).trim();
  const tags=[];
  t.after(()=>{
    spawnSync('docker',['rm','-f',name],{timeout:15000});
    for(const ref of [tag,...tags]) spawnSync('docker',['image','rm',ref],{timeout:15000});
    fs.rmSync(ctx,{recursive:true,force:true});
  });
  assert.equal(docker('ps','-aq','--filter','label=premier.pc=1'),'','Use an isolated Docker daemon without Premier sessions');
  // Native static sleep substitute: no registry, shell, base image labels or remote downloads.
  execFileSync('cc',['-static','-x','c','-','-o',path.join(ctx,'sleep')],{input:'#include <unistd.h>\nint main(void){for(;;) pause();}\n'});
  function build(suffix,label='') {
    const ref=tag.replace(':current',':'+suffix);tags.push(ref);
    fs.writeFileSync(path.join(ctx,'Dockerfile'),`FROM scratch\nCOPY sleep /bin/sleep\nENV PATH=/bin\n${label}\n`);
    docker('build','--network=none','-t',ref,ctx);
    docker('tag',ref,tag);
    return JSON.parse(docker('image','inspect',tag))[0];
  }
  const bare=build('bare');
  assert.ok(bare.Config.Labels==null,'fixture must have no label map');
  const c=loadCloud(t,dir);
  async function expect(image,flag) {
    const r=await c.check();assert.equal(r.ok,true,r.error);assert.equal(c.ready(),true);
    assert.equal(r.imageId,image.Id);assert.equal(r.buildKit,flag);
  }
  await t.test('no LABEL: ready, no kit',()=>expect(bare,false));
  await c.ensure(uid,128);
  const original=docker('inspect','-f','{{.Id}}',name);
  const win=build('win','LABEL com.premier.buildkit="win64-v1"');
  await t.test('win64-v1: ready and capable',()=>expect(win,true));
  await t.test('old session is flagged, not killed; restart uses the new ID',async()=>{
    const s=await c.status(uid,{pc:128});assert.equal(s.restartRequired,true);assert.equal(s.buildKit,false);
    assert.doesNotMatch(c.note(128,{uid}),/В новом образе есть CMake/);
    assert.equal(docker('inspect','-f','{{.Id}}',name),original);
    await c.stop(uid);await c.ensure(uid,128);
    assert.equal(docker('inspect','-f','{{.Image}}',name),win.Id);
    assert.equal((await c.status(uid,{pc:128})).restartRequired,false);
    assert.match(c.note(128,{uid}),/В новом образе есть CMake/);
  });
  const unrelated=build('other','LABEL fixture="other"');
  await t.test('other label only: ready, no stale kit',()=>expect(unrelated,false));
  await c.stop(uid);
});
