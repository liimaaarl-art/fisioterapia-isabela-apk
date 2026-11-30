const test=require('node:test');
const assert=require('node:assert/strict');
const Module=require('node:module');
const nodeCrypto=require('node:crypto');
const oldLoad=Module._load;
let bytes, revision, chunks, access, owner;
class Pool {
  async query(sql,args) {
    if(sql.startsWith('SELECT revision')) return {rows:[{revision:String(revision),updated_at:'2026-11-30T00:00:00Z',size:bytes.length,digest:nodeCrypto.createHash('sha256').update(bytes).digest('hex'),chunk:bytes.subarray(args[1]-1,args[1]-1+args[2]).toString('base64')}]};
    if(sql.startsWith('INSERT INTO app_state_uploads')){chunks.set(args[2],args[3]);return {rowCount:1};}
    throw Error('Unexpected query');
  }
  async connect(){return {query:async(sql,args)=>{
    if(sql==='BEGIN'||sql==='COMMIT'||sql==='ROLLBACK')return {};
    if(sql.startsWith('SELECT count')){const all=Buffer.concat([...chunks.entries()].sort((a,b)=>a[0]-b[0]).map(e=>e[1]));return {rows:[{parts:chunks.size,digest:nodeCrypto.createHash('sha256').update(all).digest('hex'),data:JSON.parse(all)}]};}
    if(sql.startsWith('UPDATE app_state')){if(Number(args[2])!==revision)return {rowCount:0,rows:[]};bytes=Buffer.from(args[0]);return {rowCount:1,rows:[{revision:String(++revision),updated_at:'2026-11-30T01:00:00Z'}]};}
    if(sql.startsWith('DELETE FROM app_state_uploads')){chunks.clear();return {};}
    throw Error('Unexpected transaction');
  },release(){}}}
}
Module._load=function(id,...args){if(id==='pg')return {Pool};if(id==='@vercel/functions')return {attachDatabasePool(){}};return oldLoad.call(this,id,...args)};
process.env.ISABELA_OWNER_ID='11111111-1111-4111-8111-111111111111';process.env.SUPABASE_URL='https://example.test';process.env.SUPABASE_ANON_KEY='public';
global.fetch=async()=>({ok:access,json:async()=>({id:owner})});
const handler=require('../api/state.js');
const base={version:9,patients:[],appointments:[],assessments:[],templates:[],recurrences:[],finance:[],categories:[],professionals:[]};
const uploadId='22222222-2222-4222-8222-222222222222';
function reset(){bytes=Buffer.from(JSON.stringify(base));revision=1;chunks=new Map();access=true;owner=process.env.ISABELA_OWNER_ID;}
async function call(method,body={},headers={authorization:'Bearer fake-token'},query={}){let result;const res={setHeader(){},status(s){this.s=s;return this},json(o){result={status:this.s,body:o};return result}};await handler({method,body,headers,query},res);return result;}
test('rejects missing, invalid and other-user sessions',async()=>{reset();assert.equal((await call('GET',{},{})).status,401);access=false;assert.equal((await call('GET')).status,401);access=true;owner='33333333-3333-4333-8333-333333333333';assert.equal((await call('GET')).status,403)});
test('saves complete data and detects stale revisions',async()=>{reset();let read=await call('GET');assert.equal(read.status,200);const modified={...base,patients:[{id:'test'}]}, data=Buffer.from(JSON.stringify(modified)),sha256=nodeCrypto.createHash('sha256').update(data).digest('hex');assert.equal((await call('POST',{uploadId,part:0,chunk:data.toString('base64')})).status,200);assert.equal((await call('PUT',{uploadId,parts:1,revision:'0',sha256})).status,409);assert.equal(revision,1);assert.equal((await call('PUT',{uploadId,parts:1,revision:'1',sha256})).status,200);assert.equal(revision,2);assert.equal(JSON.parse(bytes).patients[0].id,'test')});
test('does not save incomplete or tampered uploads',async()=>{reset();const data=Buffer.from(JSON.stringify(base));await call('POST',{uploadId,part:0,chunk:data.toString('base64')});assert.equal((await call('PUT',{uploadId,parts:1,revision:'1',sha256:'0'.repeat(64)})).status,400);assert.equal(revision,1)});
