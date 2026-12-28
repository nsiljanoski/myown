'use strict';
/* Encryption, lock screen and backups. A random data key encrypts everything (AES-GCM).
   That key is stored only wrapped: by a PIN-derived key and, optionally, by a biometric (WebAuthn PRF) key. */
const SNAPS=KEY+'.snaps', ITER=600000;
let lock=null, dataKey=null, queue=Promise.resolve();
const b64=b=>{let s='';new Uint8Array(b).forEach(x=>s+=String.fromCharCode(x));return btoa(s)};
const unb64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const rand=n=>crypto.getRandomValues(new Uint8Array(n));
async function seal(key,bytes){const iv=rand(12);return{iv:b64(iv),ct:b64(await crypto.subtle.encrypt({name:'AES-GCM',iv},key,bytes))}}
const open_=(key,box)=>crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(box.iv)},key,unb64(box.ct));
async function pinKey(pin,salt){
  const m=await crypto.subtle.importKey('raw',new TextEncoder().encode(pin),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:ITER,hash:'SHA-256'},m,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
const aesRaw=raw=>crypto.subtle.importKey('raw',raw,'AES-GCM',true,['encrypt','decrypt']);
async function payload(){
  const json=JSON.stringify(db);
  if(!lock)return json;
  return JSON.stringify({v:'enc',lock,data:await seal(dataKey,new TextEncoder().encode(json))});
}
function save(){ // queued, so writes keep their order
  queue=queue.then(async()=>localStorage.setItem(KEY,await payload()))
    .catch(()=>alert('Could not save: browser storage is unavailable or full.'));
  return queue;
}

/* ---------- PIN and biometrics ---------- */
const PAD='inputmode="numeric" pattern="[0-9]*"';
function askPin(title,isNew,digits=isNew){
  return new Promise(res=>{
    const d=$('#dlg');
    d.innerHTML=`<form method="dialog"><h2>${title}</h2><label>${digits?'PIN':'PIN or passphrase'}${isNew?' (at least 4 digits)':''}<input ${digits?PAD:''} name="a" type="password" autocomplete="off" required ${isNew?'minlength="4"':''}></label>${isNew?'<label>Repeat<input ${PAD} name="b" type="password" autocomplete="off" required></label>':''}<div class="btns"><button class="pri" value="ok">OK</button><button value="no" formnovalidate>Cancel</button></div></form>`;
    d.returnValue='';
    d.onclose=()=>{
      if(d.returnValue!=='ok')return res(null);
      const f=new FormData(d.querySelector('form'));
      if(isNew&&f.get('a')!==f.get('b')){alert('The two entries differ.');return res(null)}
      res(f.get('a'));
    };
    d.showModal();
  });
}
async function enableLock(){
  const pin=await askPin(lock?'New PIN':'Set a PIN',true); if(!pin)return;
  if(!dataKey)dataKey=await aesRaw(rand(32));
  const salt=rand(16), raw=await crypto.subtle.exportKey('raw',dataKey);
  lock={...lock,digits:true,salt:b64(salt),pin:await seal(await pinKey(pin,salt),raw)};
  localStorage.removeItem(SNAPS); // drop older copies (plain or old PIN)
  await save(); await snap(); render();
}
async function prfSecret(id,salt){
  const c=await navigator.credentials.get({publicKey:{challenge:rand(32),userVerification:'required',
    allowCredentials:[{type:'public-key',id}],extensions:{prf:{eval:{first:salt}}}}});
  return c.getClientExtensionResults().prf?.results?.first;
}
async function enableBio(){
  try{
    const salt=rand(32);
    const c=await navigator.credentials.create({publicKey:{challenge:rand(32),rp:{name:'My Wealth'},
      user:{id:rand(16),name:'owner',displayName:'My Wealth'},pubKeyCredParams:[{type:'public-key',alg:-7},{type:'public-key',alg:-257}],
      authenticatorSelection:{authenticatorAttachment:'platform',userVerification:'required'},extensions:{prf:{}}}});
    // Some providers (e.g. Samsung Pass) only report PRF support on first use, so try it rather than trusting the flag.
    const secret=await prfSecret(c.rawId,salt); if(!secret)throw new Error('the app that saved your passkey cannot unlock encrypted data. On Android, choose Google Password Manager as the passkey service and try again');
    lock.bio={id:b64(c.rawId),salt:b64(salt),key:await seal(await aesRaw(secret),await crypto.subtle.exportKey('raw',dataKey))};
    await save(); render(); alert('Fingerprint / face unlock is on.');
  }catch(e){alert('Not enabled, your PIN still works. Reason: '+e.message)}
}
async function unlockWith(box,how){ // returns decrypted data
  const l=box.lock;
  const wrapper=how.pin!=null?await pinKey(how.pin,unb64(l.salt)):await aesRaw(await prfSecret(unb64(l.bio.id),unb64(l.bio.salt)));
  const key=await aesRaw(await open_(wrapper,how.pin!=null?l.pin:l.bio.key));
  return{key,data:JSON.parse(new TextDecoder().decode(await open_(key,box.data)))};
}
function showLock(box){
  $('#nav').innerHTML='';
  $('#app').innerHTML=`<h1>My Wealth</h1><section class="card"><form id="unlock"><label>${box.lock.digits?'PIN':'PIN or passphrase'}<input ${box.lock.digits?PAD:''} type="password" id="pin" autocomplete="off" required></label><div class="btns"><button class="pri">Unlock</button>${box.lock.bio?'<button type="button" id="bio">Fingerprint / face</button>':''}</div></form><p class="bad" id="err"></p></section>`;
  const go=async how=>{
    try{const r=await unlockWith(box,how);lock=box.lock;dataKey=r.key;db=Object.assign(blank(),r.data);start()}
    catch(e){$('#err').textContent=how.pin!=null?'Wrong PIN.':'Biometric unlock failed. Use your PIN.'}
  };
  $('#unlock').onsubmit=e=>{e.preventDefault();go({pin:$('#pin').value})};
  if(box.lock.bio)$('#bio').onclick=()=>go({});
}

/* ---------- backups ---------- */
const snaps=()=>{try{return JSON.parse(localStorage.getItem(SNAPS))||[]}catch(e){return[]}};
async function snap(){
  const list=snaps().concat({t:new Date().toISOString(),p:await payload()}).slice(-5);
  while(list.length)try{localStorage.setItem(SNAPS,JSON.stringify(list));break}catch(e){list.shift()}
}
const every=()=>num(db.settings.backupDays);
const fileDue=()=>every()>0&&days(db.lastBackup)>=every()&&(db.savings.length||db.expenses.length||db.income.length);
async function autoBackup(){
  if(!every()||days(db.lastSnap)<every())return;
  db.lastSnap=today(); await save(); await snap();
}
async function exportFile(){
  const name=`mywealth-backup-${today()}`, text=await payload();
  const shared=new File([text],name+'.txt',{type:'text/plain'});
  try{
    if(navigator.canShare?.({files:[shared]}))await navigator.share({files:[shared]});
    else{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([text],{type:'application/json'}));a.download=name+'.json';a.click()}
  }catch(e){if(e.name!=='AbortError')alert('Backup failed: '+e.message);return}
  db.lastBackup=today(); await save(); render();
}
async function restore(text){
  try{
    let j=JSON.parse(text);
    if(j.v==='enc'){const pin=await askPin('PIN used for this backup',false,!!j.lock.digits);if(!pin)return;j=(await unlockWith(j,{pin})).data}
    if(!['savings','income','expenses'].every(n=>Array.isArray(j[n])))throw 0;
    if(!confirm('Replace current data with this backup?'))return;
    await snap(); // keep what is being replaced
    db=Object.assign(blank(),j); await save(); render();
  }catch(e){alert('Could not restore: wrong PIN or not a backup file.')}
}

/* ---------- start and auto-lock ---------- */
async function start(){render();await autoBackup();render();autoPrices()}
let hiddenAt=0;
document.addEventListener('visibilitychange',()=>{
  if(document.hidden)hiddenAt=Date.now();
  else if(hiddenAt&&lock&&dataKey&&Date.now()-hiddenAt>60000)queue.then(()=>location.reload());
  else if(hiddenAt&&(!lock||dataKey))start();
});
function boot(){
  let j={};try{j=JSON.parse(localStorage.getItem(KEY)||'{}')}catch(e){}
  if(j.v==='enc')return showLock(j);
  db=Object.assign(blank(),j);start();
}
boot();
