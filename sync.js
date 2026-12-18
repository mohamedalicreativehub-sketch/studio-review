'use strict';
// Only a scoped access proof, sequence numbers and sealed events leave the page.
function ReviewSync({secret,space,trial,readOnly,validate,update,status}){
 const url='https://script.google.com/macros/s/AKfycbwLbkWFKNDBkO-P9PNB80pamt5MezCRJtljjEGNcVtXbZ38KDkyQSjHCyd_Hhz06H4k/exec';
 const digest=s=>crypto.subtle.digest('SHA-256',enc.encode(s+'|'+secret));
 const credentials=Promise.all([
   digest('review-access-v1').then(bytes=>b64(new Uint8Array(bytes))),
   digest('review-events-v1').then(bytes=>crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['encrypt','decrypt']))
 ]);
 const random=n=>crypto.getRandomValues(new Uint8Array(n));
 const prefix=space+'-v1-'+(trial?'trial-':'')+'queue-';
 const validID=id=>typeof id==='string'&&/^[\w-]{22}$/.test(id);
 const clip=i=>Number.isInteger(i)&&i>=0&&i<6;
 const valid=e=>Array.isArray(e)&&(
    (e[0]==='note'&&e.length===2&&validate(e[1]))||
    (e[0]==='delete'&&e.length===2&&validID(e[1]))||
    (e[0]==='ok'&&e.length===3&&clip(e[1])&&typeof e[2]==='boolean'));
 const alg=(id,iv)=>({name:'AES-GCM',iv,additionalData:enc.encode('review-v1|'+id)});
 async function seal(key,id,event){
   const iv=random(12),data=enc.encode(JSON.stringify([trial,event]));
   const encrypted=new Uint8Array(await crypto.subtle.encrypt(alg(id,iv),key,data));
   const body=b64(new Uint8Array([...iv,...encrypted]));
   if(body.length>4352)throw Error('long');
   return [id,body];
 }
 async function open(key,[id,body]){
   if(!validID(id)||typeof body!=='string'||body.length>4352)return null;
   const bytes=unpack(body);
   const clear=await crypto.subtle.decrypt(alg(id,bytes.slice(0,12)),key,bytes.slice(12));
   const [mode,event]=JSON.parse(dec.decode(clear));
   if(mode!==trial||!valid(event))return null;
   return [id,event];
 }
 // Keep each unconfirmed action separately. Retrying an ID never creates a second note.
 const waiting=new Map(),confirmed=new Map();
 let version=0,busy=false,timer,failures=0,lastOrder=0,alive=true,again=false;
 function loadQueue(){
   if(readOnly)return;
   try{
     for(let i=0;i<localStorage.length;i++){
       const k=localStorage.key(i);if(!k?.startsWith(prefix))continue;
       const id=k.slice(prefix.length);
       if(!validID(id)||waiting.has(id))continue;
       if(confirmed.has(id)){localStorage.removeItem(k);continue}
       const [order,event]=JSON.parse(localStorage.getItem(k));
       if(Number.isSafeInteger(order)&&valid(event)){
         waiting.set(id,{order,event,stored:true});lastOrder=Math.max(lastOrder,order);
       }
     }
   }catch{}
 }
 const ordered=()=>Array.from(waiting).sort((a,b)=>a[1].order-b[1].order);
 function paintState(){
   const notes=new Map(),ok=new Set();
   function play(id,e){
     if(e[0]==='note'){const n=e[1].slice();n.uid=id;notes.set(id,n);ok.delete(n[0])}
     if(e[0]==='delete')notes.delete(e[1]);
     if(e[0]==='ok'){if(e[2])ok.add(e[1]);else ok.delete(e[1])}
   }
   for(const [id,e] of confirmed)play(id,e);
   for(const [id,{event}] of ordered())if(!confirmed.has(id))play(id,event);
   update(Array.from(notes.values()),Array.from(ok));
 }
 function report(state){
   status(state,waiting.size,Array.from(waiting.values()).every(item=>item.stored));
 }
 function enqueue(event,id=b64(random(16))){
   if(readOnly||!valid(event)||!validID(id)||enc.encode(JSON.stringify(event)).length>3200)return false;
   if(confirmed.has(id)||waiting.has(id))return true;
   const order=lastOrder=Math.max(Date.now(),lastOrder+1);
   let stored=false;
   try{localStorage.setItem(prefix+id,JSON.stringify([order,event]));stored=true}catch{}
   waiting.set(id,{order,event,stored});
   return true;
 }
 function add(event){
   if(!enqueue(event))return false;
   paintState();report('saving');refresh();return true;
 }
 async function exchange(){
   const [access,key]=await credentials;
   const batch=ordered().slice(0,10);
   const entries=await Promise.all(batch.map(([id,{event}])=>seal(key,id,event)));
   const abort=new AbortController(),limit=setTimeout(()=>abort.abort(),22000);
   let result;
   try{
     const res=await fetch(url,{method:'POST',credentials:'omit',referrerPolicy:'no-referrer',
      redirect:'follow',keepalive:true,headers:{'Content-Type':'text/plain;charset=UTF-8'},
      body:JSON.stringify({access,since:version,entries}),signal:abort.signal});
     if(!res.ok)throw Error('service');
     result=await res.json();
   }finally{clearTimeout(limit)}
   if(result.error)throw Error(result.error);
   const next=result.version,rows=result.entries;
   if(!Number.isSafeInteger(next)||next<version||!Array.isArray(rows)||rows.length!==next-version||
      rows.some((r,i)=>!Array.isArray(r)||r[2]!==version+i+1))throw Error('sequence');
   const opened=await Promise.all(rows.map(row=>open(key,row).catch(()=>null)));
   const changes=opened.filter(Boolean);
   for(const [id,event] of changes){
     confirmed.set(id,event);
     if(waiting.delete(id))try{localStorage.removeItem(prefix+id)}catch{}
   }
   version=next;
   if(changes.length)paintState();
   if(batch.some(([id])=>!confirmed.has(id)))throw Error('ack');
 }
 async function refresh(){
   if(!alive)return;
   clearTimeout(timer);
   if(busy){again=true;return}
   if(document.hidden&&!waiting.size)return;
   busy=true;again=false;
   try{
     await exchange();
     failures=0;report(waiting.size?'saving':'live');
   }catch(err){
     failures++;report(err.message==='full'?'full':'offline');
   }finally{
     busy=false;
     const delay=failures?Math.min(60000,3000*Math.pow(2,failures-1)):
       (again||waiting.size)?50:readOnly?8500:16500;
     if(alive&&(!document.hidden||waiting.size))timer=setTimeout(refresh,delay);
   }
 }
 function wake(){if(!document.hidden||waiting.size)refresh()}
 function onStorage(e){
   if(!readOnly&&e.key?.startsWith(prefix)){loadQueue();paintState();wake()}
 }
 // A repeat opening of the same legacy review uses the same IDs.
 async function importLegacy(legacy){
   if(!readOnly&&legacy?.length){
     for(const [i,event] of legacy.entries()){
       const bytes=await digest('review-import-v1|'+i+'|'+JSON.stringify(event));
       if(!enqueue(event,b64(new Uint8Array(bytes).slice(0,16))))throw Error('invalid');
     }
   }
   paintState();report('saving');await refresh();
   if(Array.from(waiting.values()).some(x=>!x.stored))throw Error('unsaved');
 }
 async function start(){
   loadQueue();
   if(waiting.size)paintState();
   report(waiting.size?'saving':'connecting');
   document.addEventListener('visibilitychange',wake);
   window.addEventListener('online',wake);window.addEventListener('pageshow',wake);
   window.addEventListener('storage',onStorage);
   await refresh();
 }
 function stop(){
   alive=false;clearTimeout(timer);
   document.removeEventListener('visibilitychange',wake);
   window.removeEventListener('online',wake);window.removeEventListener('pageshow',wake);
   window.removeEventListener('storage',onStorage);
 }
 return {start,add,refresh,stop,importLegacy};
}
