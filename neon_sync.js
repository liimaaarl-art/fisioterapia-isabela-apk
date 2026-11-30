/* A cópia Neon usa outro domínio e outro armazenamento local. */
const NEON_PART = 524288;
let neonRevision = '', neonTail = Promise.resolve(), neonPending = 0;
const pendingKey = 'isabela-neon-alteracoes-pendentes';

async function neonRequest(method, query='', body) {
  const {data, error} = await sb.auth.getSession();
  if (error || !data?.session?.access_token) throw new Error('A sessão expirou.');
  const response = await fetch('/api/state' + query, {
    method, cache: 'no-store',
    headers: {Authorization:'Bearer ' + data.session.access_token, ...(body ? {'Content-Type':'application/json'} : {})},
    ...(body ? {body:JSON.stringify(body)} : {})
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'A conexão com a nuvem falhou.');
  return result;
}
function neonBase64(bytes) {
  let str='';
  for (let i=0;i<bytes.length;i+=8192) str+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(str);
}
function neonBytes(b64) {
  const str=atob(b64.replace(/\s/g,'')), bytes=new Uint8Array(str.length);
  for(let i=0;i<str.length;i++)bytes[i]=str.charCodeAt(i);
  return bytes;
}
async function neonHash(bytes) {
  const result=await crypto.subtle.digest('SHA-256',bytes);
  return [...new Uint8Array(result)].map(x=>x.toString(16).padStart(2,'0')).join('');
}
async function neonSaveLocal() {
  if (db) await saveDB();
  else localStorage.setItem(fallbackKey(), JSON.stringify(statePayload()));
}
function neonFreeze(message, localSaved=true) {
  cloudConflict=true; cloudReady=false; storageMode='local-cache'; updateStorage();
  if (document.getElementById('neonSafeOverlay')) return;
  const panel=document.createElement('div'); panel.id='neonSafeOverlay';
  panel.style.cssText='position:fixed;inset:0;z-index:2147483647;background:rgba(20,30,22,.9);display:grid;place-items:center;padding:20px';
  const box=document.createElement('div');box.style.cssText='background:#fffdf4;color:#26352a;border-radius:20px;padding:24px;max-width:500px;font:16px/1.5 system-ui';
  const title=document.createElement('h2');title.textContent='Alteração não confirmada na nuvem';
  const detail=document.createElement('p');detail.textContent=message+' Baixe uma cópia neste aparelho e peça ajuda antes de continuar. Não limpe os dados do navegador.';
  const button=document.createElement('button');button.textContent='Baixar cópia de segurança';button.style.cssText='padding:14px;background:#374d39;color:white;border:0;border-radius:10px;font-weight:bold';
  button.onclick=async()=>{try{if(localSaved&&db)await loadDB();exportBackup()}catch(e){alert('Não foi possível baixar a cópia. Mantenha esta tela aberta.')}};
  box.append(title,detail,button);panel.append(box);document.body.append(panel);
}

loadCloudState=async function() {
  if (!currentUser) throw new Error('Usuário não autenticado.');
  let chunks=[], size=0, revision='', digest='', updated='';
  for(let part=0;;part++) {
    const result=await neonRequest('GET','?part='+part);
    if (!part) {size=Number(result.size);revision=String(result.revision);digest=result.digest;updated=result.updated_at;if(!Number.isSafeInteger(size)||size<1||size>512*NEON_PART)throw new Error('Tamanho de dados inválido.');}
    if (String(result.revision)!==revision || Number(result.size)!==size || result.digest!==digest) throw new Error('Os dados mudaram durante a leitura. Tente novamente.');
    const bytes=neonBytes(result.chunk||'');chunks.push(bytes);
    if ((part+1)*NEON_PART>=size)break;
  }
  const all=new Uint8Array(size);let offset=0;
  for(const chunk of chunks){all.set(chunk,offset);offset+=chunk.length;}
  if(offset!==size || await neonHash(all)!==digest)throw new Error('Não foi possível confirmar a integridade dos dados.');
  const state=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(all));
  applyState(state);neonRevision=revision;lastCloudSync=updated;cloudReady=true;return true;
};

saveCloudState=async function() {
  if (!currentUser || !cloudReady || !neonRevision || cloudConflict) throw new Error('Não é possível salvar sem conferir a cópia pendente.');
  neonPending++;
  let savedLocal=false;
  try {
    localStorage.setItem(pendingKey,currentUser.id);
    await neonSaveLocal(); savedLocal=true;
    const task=neonTail.then(async()=>{
      if(cloudConflict)throw new Error('Há alterações pendentes de conferência.');
      const bytes=new TextEncoder().encode(JSON.stringify(statePayload()));
      if(bytes.length>512*NEON_PART)throw new Error('O tamanho máximo da cópia foi atingido.');
      const parts=Math.ceil(bytes.length/NEON_PART), uploadId=crypto.randomUUID(), sha256=await neonHash(bytes);
      for(let i=0;i<parts;i++)await neonRequest('POST','',{uploadId,part:i,chunk:neonBase64(bytes.subarray(i*NEON_PART,(i+1)*NEON_PART))});
      const result=await neonRequest('PUT','',{uploadId,parts,revision:neonRevision,sha256});
      if(!/^\d+$/.test(String(result.revision))||!result.updated_at)throw new Error('O banco não confirmou o salvamento.');
      neonRevision=String(result.revision);lastCloudSync=result.updated_at;cloudReady=true;storageMode='supabase';
    });
    neonTail=task.catch(()=>{});
    await task;
  } catch(e) {
    neonFreeze(savedLocal ? 'A alteração pode estar somente neste aparelho.' : 'Não foi possível confirmar a cópia local; baixe os dados agora.',savedLocal);
    throw e;
  } finally {
    neonPending--;
    if(!neonPending && !cloudConflict) localStorage.removeItem(pendingKey);
    updateStorage();
  }
};
persist=async function(noRender=false) {
  syncing=true;updateStorage();
  try {await saveCloudState();if(!noRender)render();}
  finally {syncing=false;updateStorage();}
};
enterAuthenticatedApp=async function(user) {
  if(currentUser)return;
  currentUser=user;cloudReady=false;document.getElementById('cloudUser').textContent=user.email||'';
  try {
    await loadLocalCache();
    if(localStorage.getItem(pendingKey)===user.id) {
      document.getElementById('authScreen').style.display='none';document.getElementById('appShell').style.display='grid';render();
      neonFreeze('Este aparelho tem uma alteração que precisa ser conferida.');return;
    }
    await loadCloudState();seed();await neonSaveLocal();
    document.getElementById('authScreen').style.display='none';document.getElementById('appShell').style.display='grid';updateStorage();render();
  } catch(e) {
    currentUser=null;cloudReady=false;document.getElementById('authScreen').style.display='flex';document.getElementById('appShell').style.display='none';
    document.getElementById('authMsg').textContent='Não foi possível carregar a cópia com segurança. Confira a conexão e tente novamente.';
    throw e;
  }
};
syncNow=async function() {
  if(!currentUser)return;
  if(cloudConflict||neonPending||localStorage.getItem(pendingKey)){neonFreeze('Este aparelho tem alterações que precisam ser conferidas.');return;}
  try {syncing=true;updateStorage();await loadCloudState();await neonSaveLocal();render();alert('Sincronização concluída.');}
  catch(e){alert('Não foi possível sincronizar: '+(e.message||e));}
  finally{syncing=false;updateStorage();}
};
updateStorage=function() {
  const el=document.getElementById('storageInfo');if(!el)return;
  if(syncing){el.textContent='Sincronizando com a nuvem…';return;}
  el.textContent=cloudReady ? 'Nuvem conectada • '+patients.length+' pacientes • '+appointments.length+' visitas' : 'Cópia local • sincronização pendente';
};
