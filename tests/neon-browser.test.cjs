const { chromium } = require('playwright');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
(async()=>{
  let state={version:9,patients:[],appointments:[],assessments:[],templates:[],recurrences:[],finance:[],categories:[],professionals:[]},rev=1,fail=false;
  const chunks=new Map();
  const browser=await chromium.launch({headless:true,executablePath:'/usr/bin/chromium',args:['--no-sandbox']});
  async function open(){
    const context=await browser.newContext();
    await context.route('https://cdn.jsdelivr.net/npm/@supabase/**',route=>route.fulfill({status:200,contentType:'application/javascript',body:`window.supabase={createClient(){const user={id:'11111111-1111-4111-8111-111111111111',email:'teste@exemplo.com'};return {auth:{getSession:async()=>({data:{session:{user,access_token:'mock-token'}}}),onAuthStateChange:()=>{},signOut:async()=>{}},functions:{invoke:async()=>({data:{}})}}}}`}));
    await context.route('**/api/state**',async route=>{
      const req=route.request();if(fail)return route.abort('failed');
      const respond=(status,obj)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(obj)});
      if(req.method()==='GET'){
        const data=Buffer.from(JSON.stringify(state)), part=Number(new URL(req.url()).searchParams.get('part')||0),size=524288;
        return respond(200,{revision:String(rev),updated_at:new Date().toISOString(),size:data.length,digest:crypto.createHash('sha256').update(data).digest('hex'),chunk:data.subarray(part*size,(part+1)*size).toString('base64')});
      }
      const data=req.postDataJSON();
      if(req.method()==='POST'){if(!chunks.has(data.uploadId))chunks.set(data.uploadId,[]);chunks.get(data.uploadId)[data.part]=Buffer.from(data.chunk,'base64');return respond(200,{ok:true})}
      const buf=Buffer.concat(chunks.get(data.uploadId));assert.equal(crypto.createHash('sha256').update(buf).digest('hex'),data.sha256);
      if(Number(data.revision)!==rev)return respond(409,{error:'Os dados foram modificados em outro aparelho.'});
      state=JSON.parse(buf.toString());rev++;return respond(200,{revision:String(rev),updated_at:new Date().toISOString()});
    });
    const page=await context.newPage();
    page.on('pageerror',e=>console.error('pageerror:',e.message));
    await page.goto('http://127.0.0.1:8765/',{waitUntil:'load'});
    await page.waitForFunction(()=>document.getElementById('appShell').style.display==='grid');
    return {context,page};
  }
  try{
    const a=await open(), b=await open();
    assert.equal(await a.page.evaluate(()=>patients.length),0);
    await a.page.evaluate(async()=>{patients.push({id:'a',name:'Paciente fictício',observacoes:[],evolucoes:[],relatorios:[]});await persist(true)});
    assert.equal(state.patients.length,1);
    const stale=await b.page.evaluate(async()=>{patients.push({id:'b',name:'Outro fictício',observacoes:[],evolucoes:[],relatorios:[]});try{await persist(true);return false}catch{return true}});
    assert.equal(stale,true);
    assert.equal(await b.page.locator('#neonSafeOverlay').count(),1);
    assert.equal(state.patients[0].id,'a');
    await b.page.reload({waitUntil:'load'});await b.page.waitForSelector('#neonSafeOverlay');
    const localIds=await b.page.evaluate(()=>patients.map(p=>p.id));assert.deepEqual(localIds,['b']);
    const c=await open();fail=true;
    assert.equal(await c.page.evaluate(async()=>{patients.push({id:'c',name:'Fictício C',observacoes:[],evolucoes:[],relatorios:[]});try{await persist(true);return false}catch{return true}}),true);
    assert.equal(await c.page.locator('#neonSafeOverlay').count(),1);
    fail=false;await c.page.reload({waitUntil:'load'});await c.page.waitForSelector('#neonSafeOverlay');
    assert.deepEqual(await c.page.evaluate(()=>patients.map(p=>p.id)),['a','c']);
    console.log('PASS: leitura, gravação, conflito entre aparelhos e preservação após falha e recarga.');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
