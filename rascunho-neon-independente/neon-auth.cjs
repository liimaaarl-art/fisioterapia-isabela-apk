const { createPublicKey, verify } = require('node:crypto');
module.exports = async function verifyToken(header) {
  const match=/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(header || '');
  if(!match || !process.env.AUTH_JWKS_URL || !process.env.AUTH_ISSUER || !process.env.OWNER_ID) return false;
  try {
    const [h,p,s]=match[1].split('.');
    const meta=JSON.parse(Buffer.from(h,'base64url').toString('utf8'));
    const payload=JSON.parse(Buffer.from(p,'base64url').toString('utf8'));
    const now=Math.floor(Date.now()/1000);
    if(meta.alg!=='EdDSA'||typeof meta.kid!=='string'||payload.iss!==process.env.AUTH_ISSUER||
       payload.sub!==process.env.OWNER_ID||!Number.isInteger(payload.exp)||payload.exp<=now||
       (payload.nbf!==undefined&&(!Number.isInteger(payload.nbf)||payload.nbf>now)))return false;
    const res=await fetch(process.env.AUTH_JWKS_URL,{redirect:'error',signal:AbortSignal.timeout(10000)});
    if(!res.ok)return false;
    const keys=(await res.json()).keys;
    if(!Array.isArray(keys))return false;
    const matches=keys.filter(k=>k.kid===meta.kid&&k.kty==='OKP'&&k.crv==='Ed25519'&&(!k.alg||k.alg==='EdDSA')&&(!k.use||k.use==='sig'));
    return matches.length===1&&verify(null,Buffer.from(h+'.'+p),createPublicKey({key:matches[0],format:'jwk'}),Buffer.from(s,'base64url'));
  } catch { return false; }
};
