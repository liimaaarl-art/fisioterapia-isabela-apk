import { createPublicKey, verify as verifySignature } from 'node:crypto';
import { readBody, transcribeAudio, generateText, RequestError } from './groq-core.mjs';

const response = (status, data, origin) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store',
    ...(origin ? {'Access-Control-Allow-Origin': origin, 'Vary': 'Origin'} : {}) }
});
function allowOrigin(req) {
  const origin=req.headers.get('origin');
  return origin && (process.env.APP_ALLOWED_ORIGINS || '').split(',').map(s=>s.trim()).includes(origin) ? origin : '';
}
async function authorize(req) {
  const header=req.headers.get('authorization') || '';
  const match=/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(header);
  if (!match || !process.env.AUTH_JWKS_URL || !process.env.AUTH_ISSUER || !process.env.OWNER_ID) return false;
  try {
    const [protected64,payload64,signature64]=match[1].split('.');
    const protectedHeader=JSON.parse(Buffer.from(protected64,'base64url').toString('utf8'));
    const payload=JSON.parse(Buffer.from(payload64,'base64url').toString('utf8'));
    const now=Math.floor(Date.now()/1000);
    if (protectedHeader.alg!=='EdDSA' || typeof protectedHeader.kid!=='string' ||
        payload.iss!==process.env.AUTH_ISSUER || payload.sub!==process.env.OWNER_ID ||
        !Number.isInteger(payload.exp) || payload.exp<=now ||
        (payload.nbf!==undefined && (!Number.isInteger(payload.nbf) || payload.nbf>now))) return false;
    const jwksResponse=await fetch(process.env.AUTH_JWKS_URL,{signal:AbortSignal.timeout(10000),redirect:'error'});
    if(!jwksResponse.ok) return false;
    const keys=(await jwksResponse.json()).keys;
    if(!Array.isArray(keys)) return false;
    const matching=keys.filter(k=>k.kid===protectedHeader.kid && k.kty==='OKP' && k.crv==='Ed25519' && (!k.alg||k.alg==='EdDSA') && (!k.use||k.use==='sig'));
    if(matching.length!==1) return false;
    const key=createPublicKey({key:matching[0],format:'jwk'});
    return verifySignature(null,Buffer.from(protected64+'.'+payload64),key,Buffer.from(signature64,'base64url'));
  } catch { return false; }
}
export default {
  async fetch(req) {
    const origin=allowOrigin(req);
    if(req.method==='OPTIONS') {
      if(!origin) return new Response(null,{status:403});
      return new Response(null,{status:204,headers:{'Access-Control-Allow-Origin':origin,'Vary':'Origin',
        'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'authorization, content-type'}});
    }
    if(req.method!=='POST') return response(405,{error:'Use POST.'},origin);
    if(req.headers.get('origin') && !origin) return response(403,{error:'Origem não permitida.'});
    if(!await authorize(req)) return response(401,{error:'Sessão inválida ou expirada.'},origin);
    if(!(req.headers.get('content-type')||'').toLowerCase().startsWith('application/json')) return response(415,{error:'Envie application/json.'},origin);
    try {
      const body=await readBody(req);
      if(body.mode==='status')return response(200,{provider:'groq',ready:Boolean(process.env.GROQ_API_KEY)},origin);
      const result=body.mode==='transcribe' ? await transcribeAudio(body) : await generateText(body);
      return response(200,result,origin);
    } catch(error) {
      if(error instanceof RequestError)return response(error.status,{error:error.message},origin);
      console.error('AI request failed:',error?.name||'unknown');
      return response(502,{error:'Não foi possível processar a solicitação. Tente novamente.'},origin);
    }
  }
};
