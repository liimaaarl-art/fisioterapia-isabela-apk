import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import handler from '../neon-function/index.mjs';

const {publicKey,privateKey}=generateKeyPairSync('ed25519');
const jwk={...publicKey.export({format:'jwk'}),kid:'test-key',alg:'EdDSA',use:'sig'};
const owner='11111111-1111-4111-8111-111111111111', origin='https://example.invalid';
const originalFetch=globalThis.fetch;
before(()=>{
  process.env.AUTH_JWKS_URL='https://auth.invalid/jwks';process.env.AUTH_ISSUER='https://auth.invalid';
  process.env.OWNER_ID=owner;process.env.APP_ALLOWED_ORIGINS=origin;process.env.GROQ_API_KEY='synthetic-key';
  globalThis.fetch=async(url,opts={})=>{
    if(String(url)==='https://auth.invalid/jwks')return Response.json({keys:[jwk]});
    if(String(url).endsWith('/chat/completions'))return Response.json({choices:[{message:{content:'Resposta fictícia'}}]});
    if(String(url).endsWith('/audio/transcriptions'))return Response.json({text:'Transcrição fictícia'});
    throw new Error('unexpected URL');
  };
});
after(()=>{globalThis.fetch=originalFetch});
function token(payload={}) {
  const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
  const header=enc({alg:'EdDSA',kid:'test-key'}),body=enc({iss:'https://auth.invalid',sub:owner,exp:Math.floor(Date.now()/1000)+60,...payload});
  return header+'.'+body+'.'+sign(null,Buffer.from(header+'.'+body),privateKey).toString('base64url');
}
function req(body,auth,customOrigin=origin){return new Request('https://function.invalid/',{method:'POST',headers:{origin:customOrigin,authorization:'Bearer '+auth,'content-type':'application/json'},body:JSON.stringify(body)})}
test('rejects missing, expired, other-user and disallowed-origin access',async()=>{
 const body={mode:'query',question:'teste',context:''};
 assert.equal((await handler.fetch(req(body,'x'))).status,401);
 assert.equal((await handler.fetch(req(body,token({sub:'wrong'})))).status,401);
 assert.equal((await handler.fetch(req(body,token({exp:1})))).status,401);
 assert.equal((await handler.fetch(req(body,token(),'https://other.invalid'))).status,403);
});
test('preserves text and audio request shapes',async()=>{
 let a=await handler.fetch(req({mode:'query',question:'teste',context:''},token()));
 assert.equal(a.status,200);assert.equal((await a.json()).text,'Resposta fictícia');
 let b=await handler.fetch(req({mode:'transcribe',audioBase64:'AA==',mimeType:'audio/webm'},token()));
 assert.equal(b.status,200);assert.equal((await b.json()).text,'Transcrição fictícia');
});
test('rejects invalid audio and never exposes the key',async()=>{
 let r=await handler.fetch(req({mode:'transcribe',audioBase64:'?',mimeType:'audio/webm'},token()));
 assert.equal(r.status,400);assert.equal((await r.text()).includes('synthetic-key'),false);
});
