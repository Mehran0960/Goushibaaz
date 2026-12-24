
const encoder = new TextEncoder();
const decoder = new TextDecoder();
let jwksCache = null;
let jwksFetchedAt = 0;
const allowedRepos = new Set(["Mehran0960/Goushibaaz","Mehran0960/ai_news_bot"]);

function json(data,status=200){return new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store"}});}
function b64urlBytes(value){const s=value.replace(/-/g,"+").replace(/_/g,"/");const p=s+"=".repeat((4-s.length%4)%4);const b=atob(p);const o=new Uint8Array(b.length);for(let i=0;i<b.length;i++)o[i]=b.charCodeAt(i);return o;}
function fromHex(value){if(!/^[0-9a-f]{64}$/i.test(value))throw new Error("vault_key_invalid");const o=new Uint8Array(32);for(let i=0;i<32;i++)o[i]=parseInt(value.slice(i*2,i*2+2),16);return o;}
function toBase64(bytes){let b="";for(let i=0;i<bytes.length;i++)b+=String.fromCharCode(bytes[i]);return btoa(b);}
async function getJwks(){const now=Date.now();if(jwksCache&&now-jwksFetchedAt<600000)return jwksCache;const r=await fetch("https://token.actions.githubusercontent.com/.well-known/jwks",{headers:{Accept:"application/json"},cf:{cacheTtl:300,cacheEverything:true}});if(!r.ok)throw new Error("github_jwks_unavailable");const d=await r.json();if(!Array.isArray(d.keys))throw new Error("github_jwks_invalid");jwksCache=d.keys;jwksFetchedAt=now;return jwksCache;}
async function verifyOidc(request,repository,code=""){
  const auth=request.headers.get("authorization")||"";
  const match=auth.match(/^Bearer\s+([^\s]+)$/i);
  if(!match)throw new Error("oidc_token_missing");
  const parts=match[1].split(".");
  if(parts.length!==3)throw new Error("oidc_token_malformed");
  const header=JSON.parse(decoder.decode(b64urlBytes(parts[0])));
  const claims=JSON.parse(decoder.decode(b64urlBytes(parts[1])));
  if(header.alg!=="RS256"||!header.kid)throw new Error("oidc_algorithm_rejected");
  let keys=await getJwks();
  let jwk=keys.find(k=>k.kid===header.kid&&k.kty==="RSA"&&(!k.use||k.use==="sig"));
  if(!jwk){jwksCache=null;jwksFetchedAt=0;keys=await getJwks();jwk=keys.find(k=>k.kid===header.kid&&k.kty==="RSA"&&(!k.use||k.use==="sig"));}
  if(!jwk)throw new Error("oidc_signing_key_unknown");
  const key=await crypto.subtle.importKey("jwk",jwk,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
  const valid=await crypto.subtle.verify("RSASSA-PKCS1-v1_5",key,b64urlBytes(parts[2]),encoder.encode(parts[0]+"."+parts[1]));
  if(!valid)throw new Error("oidc_signature_invalid");
  const now=Math.floor(Date.now()/1000);
  const aud=Array.isArray(claims.aud)?claims.aud:[claims.aud];
  if(claims.iss!=="https://token.actions.githubusercontent.com")throw new Error("oidc_issuer_rejected");
  if(!aud.includes("filo-card-rollback-vault"))throw new Error("oidc_audience_rejected");
  if(!Number.isFinite(claims.exp)||claims.exp<=now)throw new Error("oidc_expired");
  if(claims.nbf&&claims.nbf>now+30)throw new Error("oidc_not_yet_valid");
  if(claims.repository!==repository||!allowedRepos.has(repository))throw new Error("oidc_repo_rejected");
  if(claims.ref!=="refs/heads/main")throw new Error("oidc_ref_rejected");
  if(code==="metrics"){
    if(repository!=="Mehran0960/Goushibaaz")throw new Error("oidc_metrics_repo_rejected");
    if(claims.workflow_ref!==repository+"/.github/workflows/filo-account-metrics-sync.yml@refs/heads/main")throw new Error("oidc_metrics_workflow_rejected");
    if(!["workflow_dispatch","schedule"].includes(claims.event_name))throw new Error("oidc_metrics_event_rejected");
    if(claims.event_name==="workflow_dispatch"&&!["github-actions[bot]","Mehran0960"].includes(claims.actor))throw new Error("oidc_metrics_actor_rejected");
    if(claims.event_name==="schedule"&&!["Mehran0960","github-actions[bot]"].includes(claims.actor))throw new Error("oidc_metrics_schedule_actor_rejected");
  }else if(
    repository==="Mehran0960/Goushibaaz"&&
    claims.workflow_ref===repository+"/.github/workflows/filo-one-video-title-correction.yml@refs/heads/main"&&
    claims.event_name==="issues"&&
    claims.actor==="Mehran0960"
  ){
    // Exact owner-triggered one-video title correction workflow only.
  }else{
    if(claims.actor!=="github-actions[bot]")throw new Error("oidc_actor_rejected");
    if(claims.event_name!=="workflow_dispatch")throw new Error("oidc_event_rejected");
    if(claims.workflow_ref!==repository+"/.github/workflows/filo-card-transaction.yml@refs/heads/main")throw new Error("oidc_workflow_rejected");
  }
}
async function cryptoKey(env){return crypto.subtle.importKey("raw",fromHex(env.VAULT_KEY),{name:"AES-GCM"},false,["encrypt","decrypt"]);}
function aadFor(repo,code,tx){return encoder.encode(repo+"|"+code+"|"+tx);}
async function encryptSnapshot(snapshot,repo,code,tx,env){
  const iv=crypto.getRandomValues(new Uint8Array(12));const key=await cryptoKey(env);
  const sealed=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:aadFor(repo,code,tx)},key,encoder.encode(JSON.stringify(snapshot)));
  return JSON.stringify({version:1,iv:toBase64(iv),ciphertext:toBase64(new Uint8Array(sealed))});
}
async function decryptSnapshot(envelope,repo,code,tx,env){
  const e=JSON.parse(envelope);if(e.version!==1||!e.iv||!e.ciphertext)throw new Error("backup_envelope_invalid");
  const key=await cryptoKey(env);
  const clear=await crypto.subtle.decrypt({name:"AES-GCM",iv:Uint8Array.from(atob(e.iv),c=>c.charCodeAt(0)),additionalData:aadFor(repo,code,tx)},key,Uint8Array.from(atob(e.ciphertext),c=>c.charCodeAt(0)));
  return JSON.parse(decoder.decode(clear));
}
function validate(repo,code,tx){
  if(!allowedRepos.has(repo))throw new Error("repository_rejected");
  if(!/^[A-Za-z0-9]{6,16}$/.test(code))throw new Error("video_code_rejected");
  if(!/^[A-Za-z0-9-]{8,80}$/.test(tx))throw new Error("transaction_id_rejected");
}
function backupKey(repo,code,tx){return "backup:"+repo+":"+code+":"+tx;}
async function readBackup(env,key){
  return env.BACKUPS_DB.prepare("SELECT payload, expires_at FROM encrypted_backups WHERE id = ?").bind(key).first();
}
async function deleteBackup(env,key){
  return env.BACKUPS_DB.prepare("DELETE FROM encrypted_backups WHERE id = ?").bind(key).run();
}
async function route(request,env){
  const url=new URL(request.url);
  if(url.pathname==="/health"&&request.method==="GET")return json({ok:true,store:"D1",encrypted:true});
  if(request.method==="POST"&&url.pathname==="/v1/backups"){
    const b=await request.json();const repo=String(b.repository||"");const code=String(b.videoCode||"");const tx=String(b.transactionId||"");
    validate(repo,code,tx);await verifyOidc(request,repo,code);
    const snapshot=b.snapshot;
    if(!snapshot||typeof snapshot!=="object"||Array.isArray(snapshot))return json({error:"snapshot_invalid"},400);
    if(!Array.isArray(snapshot.cards)||!snapshot.id)return json({error:"snapshot_shape_invalid"},400);
    if(snapshot.jost_save_cards!==false)return json({error:"snapshot_not_normalized"},400);
    if(JSON.stringify(snapshot).length>500000)return json({error:"snapshot_too_large"},413);
    const key=backupKey(repo,code,tx);
    const now=Math.floor(Date.now()/1000);
    await env.BACKUPS_DB.prepare("DELETE FROM encrypted_backups WHERE expires_at <= ?").bind(now).run();
    if(await readBackup(env,key))return json({error:"backup_already_exists"},409);
    const encrypted=await encryptSnapshot(snapshot,repo,code,tx,env);
    await env.BACKUPS_DB.prepare("INSERT INTO encrypted_backups (id,payload,created_at,expires_at) VALUES (?,?,?,?)").bind(key,encrypted,now,now+604800).run();
    return json({backupId:tx,expiresInSeconds:604800,encrypted:true,store:"D1"},201);
  }
  const m=url.pathname.match(/^\/v1\/backups\/([A-Za-z0-9-]{8,80})$/);
  if(!m)return json({error:"not_found"},404);
  const tx=m[1];const repo=String(url.searchParams.get("repository")||"");const code=String(url.searchParams.get("videoCode")||"");
  validate(repo,code,tx);await verifyOidc(request,repo,code);
  const key=backupKey(repo,code,tx);
  if(request.method==="GET"){
    const row=await readBackup(env,key);if(!row)return json({error:"backup_not_found_or_expired"},404);
    if(Number(row.expires_at)<=Math.floor(Date.now()/1000)){await deleteBackup(env,key);return json({error:"backup_not_found_or_expired"},404);}
    return json({backupId:tx,snapshot:await decryptSnapshot(row.payload,repo,code,tx,env),store:"D1"});
  }
  if(request.method==="DELETE"){
    const row=await readBackup(env,key);if(!row)return json({error:"backup_not_found_or_expired"},404);
    await deleteBackup(env,key);return json({deleted:true,backupId:tx});
  }
  return json({error:"method_not_allowed"},405);
}
export default {async fetch(request,env){try{return await route(request,env);}catch(e){const m=String(e&&e.message||"request_failed");const s=m.startsWith("oidc_")||m.includes("token")?401:400;return json({error:m},s);}}};
