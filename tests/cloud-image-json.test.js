'use strict';
// Parser tests supplement (not replace) the Docker integration suite.
const test=require('node:test'),assert=require('node:assert/strict');
const {parseImageKit}=require('../cloud-image-kit');
for(const [name,Config,expected] of [
  ['absent Labels',{},false],['null Labels',{Labels:null},false],
  ['different label',{Labels:{other:'win64-v1'}},false],
  ['unsupported version',{Labels:{'com.premier.buildkit':'win64-v2'}},false],
  ['win64-v1',{Labels:{'com.premier.buildkit':'win64-v1'}},true]
]) test(name,()=>assert.deepEqual(parseImageKit('id',JSON.stringify([{Id:'id',Config}])),{id:'id',buildKit:expected}));
test('invalid JSON, empty array or different ID cannot populate cache',()=>{
  for(const data of ['{','[]','null','[{"Id":"other"}]']) assert.equal(parseImageKit('id',data),null);
});
