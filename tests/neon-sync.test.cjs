const test=require('node:test'), assert=require('node:assert/strict'), vm=require('node:vm'), fs=require('node:fs'), crypto=require('node:crypto');
function setup() {
 let state={version:9,patients:[],appointments:[],assessments:[],templates:[],recurrences:[],finance:[],categories:[],professionals:[]}, rev=1, offline=false, local=null;
 const pending=new Map(), mem=new Map(), els=new Map();
 function element(){return {style:{},append(...x){},set textContent(s){this.text=s},get textContent(){return this.text}}}
 const document={body:{append(e){els.set(e.id,e)}},getElementById(id){return els.get(id)||null},createElement:element};
 const ctx={console,document,crypto:crypto.webcrypto,TextEncoder,TextDecoder,Uint8Array,Date,JSON,Promise,
   btoa:x=>Buffer.from(x,'binary').toString('base64'),atob:x=>Buffer.from(x,'base64').toString('binary'),
   localStorage:{setItem:(k,v)=>mem.set(k,String(v)),getItem:k=>mem.get(k)||null,removeItem:k=>mem.delete(k)},
   currentUser:{id:'test-user'},cloudReady:false,cloudConflict:false,syncing:false,storageMode:'',lastCloudSync:'',db:{},patients:[],appointments:[],
   sb:{auth:{getSession:async()=>({data:{session:{access_token:'test-token'}}})}},
   statePayload:()=>state,applyState:s=>{state=s;ctx.patients=s.patients;ctx.appointments=s.appointments},
   saveDB:async()=>{local=structuredClone(state)},loadDB:async()=>{state=structuredClone(local)},fallbackKey:()=>'',render(){},seed(){},exportBackup(){},alert(){},
   loadCloudState:null,saveCloudState:null,persist:null,enterAuthenticatedApp:null,syncNow:null,updateStorage:null,
   fetch:async(url,opts)=>{
     if(offline)throw Error('offline');
     const method=opts.method, data=Buffer.from(JSON.stringify(stateRemote));
     if(method==='GET'){const part=Number(new URL('https://x'+url).searchParams.get('part'));return {ok:true,json:async()=>({revision:String(rev),size:data.length,updated_at:'2026-11-30T00:00:00Z',digest:crypto.createHash('sha256').update(data).digest('hex'),chunk:data.subarray(part*524288,(part+1)*524288).toString('base64')})}}
     const body=JSON.parse(opts.body);
     if(method==='POST'){if(!pending.has(body.uploadId))pending.set(body.uploadId,[]);pending.get(body.uploadId)[body.part]=Buffer.from(body.chunk,'base64');return {ok:true,json:async()=>({ok:true})}}
     if(Number(body.revision)!==rev)return {ok:false,json:async()=>({error:'Conflito'})};
     const all=Buffer.concat(pending.get(body.uploadId));
     if(crypto.createHash('sha256').update(all).digest('hex')!==body.sha256)throw Error('bad checksum');
     stateRemote=JSON.parse(all.toString());rev++;return {ok:true,json:async()=>({revision:String(rev),updated_at:'2026-11-30T00:00:00Z'})};
   }
 };
 let stateRemote=structuredClone(state);
 vm.createContext(ctx);vm.runInContext(fs.readFileSync('neon_sync.js','utf8'),ctx);
 return {ctx,mem,get remote(){return stateRemote},get local(){return local},set offline(x){offline=x},conflict(){rev++},set state(x){state=x}};
}
test('downloads, uploads multiple chunks and verifies digest',async()=>{
 const x=setup();await x.ctx.loadCloudState();x.ctx.patients.push({id:'p',notes:'á'.repeat(600000)});await x.ctx.persist(true);
 assert.equal(x.remote.patients[0].notes.length,600000);assert.equal(x.mem.has('isabela-neon-alteracoes-pendentes'),false);
});
test('preserves local changes and blocks the interface on a conflict',async()=>{
 const x=setup();await x.ctx.loadCloudState();x.ctx.patients.push({id:'pending'});x.conflict();await assert.rejects(x.ctx.persist(true));
 assert.equal(x.local.patients[0].id,'pending');assert.equal(x.mem.has('isabela-neon-alteracoes-pendentes'),true);assert.ok(x.ctx.document.getElementById('neonSafeOverlay'));assert.equal(x.remote.patients.length,0);
});
test('preserves a local copy when network fails',async()=>{
 const x=setup();await x.ctx.loadCloudState();x.ctx.patients.push({id:'offline'});x.offline=true;await assert.rejects(x.ctx.persist(true));
 assert.equal(x.local.patients[0].id,'offline');assert.ok(x.ctx.document.getElementById('neonSafeOverlay'));assert.equal(x.remote.patients.length,0);
});
