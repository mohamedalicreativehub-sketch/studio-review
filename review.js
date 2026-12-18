'use strict';
const $=q=>document.querySelector(q), $$=q=>[...document.querySelectorAll(q)];
const v=$('#video'),field=$('#msg'), welcome=$('#welcome'),out=$('#outbox');
const enc=new TextEncoder(),dec=new TextDecoder();
const b64=b=>btoa(Array.from(b,c=>String.fromCharCode(c)).join('')).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const unpack=s=>Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
const [code,returns]=location.hash.slice(1).split('~');
const session=Array.from(crypto.getRandomValues(new Uint8Array(12)),n=>n.toString(16).padStart(2,'0')).join('');
const hex=n=>String(n).padStart(2,'0');
const clock=(ms,precise=true)=>hex(Math.floor(ms/60000))+':'+hex(Math.floor(ms/1000)%60)+(precise?'.'+hex(Math.floor(ms%1000/10)):'');
const currentMS=()=>Math.round((v.currentTime||0)*1000);
const el=(tag,c='',t='')=>{let a=document.createElement(tag);if(c)a.className=c;a.textContent=t;return a};
const sym=id=>{const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),use=document.createElementNS(svg.namespaceURI,'use');use.setAttribute('href','#'+id);svg.append(use);return svg};
let key,files,idn,brand,active=0,notes=[],ok=[],drafts={},cacheKey,store=true,sw=false,openToken=0,started=false,blobURL='',timer,reminder,reportText='',reportURL='',animateToken=0,pending=null;
const incoming=!!returns;
function notice(text){let t=$('#toast');t.textContent=text;t.hidden=false;clearTimeout(timer);timer=setTimeout(()=>t.hidden=true,3200)}
function info(head,body,retry=false){$('#lockTitle').textContent=head;$('#lockInfo').textContent=body;$('#retry').hidden=!retry}
$('#retry').onclick=()=>location.reload();
function remember(){
 if(incoming)return;
 try{localStorage.setItem(cacheKey,JSON.stringify({notes,ok,drafts}))}catch{store=false}
 $('#status').textContent=!store?'Stockage indisponible. Envoyez vos retours avant de fermer.':notes.length||ok.length?'Retours enregistrés sur cet appareil':'';
}
function validate(n){return Array.isArray(n)&&n.length===3&&Number.isInteger(n[0])&&n[0]>=0&&n[0]<6&&Number.isInteger(n[1])&&n[1]>=0&&n[1]<=Math.ceil(files[n[0]].duration*1000)+50&&typeof n[2]==='string'&&n[2].length<=700}
async function compressed(bytes,inflate){
 const algorithm=inflate?new DecompressionStream('deflate'):new CompressionStream('deflate');
 const reader=new Blob([bytes]).stream().pipeThrough(algorithm).getReader(),chunks=[];
 let size=0;while(true){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>180000)throw Error();chunks.push(value)}
 return new Uint8Array(await new Blob(chunks).arrayBuffer());
}
async function snapshot(){
 const data=enc.encode(JSON.stringify([notes,ok])),iv=crypto.getRandomValues(new Uint8Array(12));
 let compressedData=data,flag='n';
 if('CompressionStream'in window&&data.length>160){compressedData=await compressed(data,false);flag='z'}
 const sealed=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},key,compressedData));
 return location.href.split('#')[0]+'#'+code+'~'+flag+b64(new Uint8Array([...iv,...sealed]));
}
async function restore(){
 if(returns.length>50000)throw Error();
 const a=unpack(returns.slice(1));
 let buf=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:a.slice(0,12)},key,a.slice(12)));
 if(returns[0]==='z')buf=await compressed(buf,true);
 const [n,o]=JSON.parse(dec.decode(buf));
 if(!Array.isArray(n)||!n.every(validate)||!Array.isArray(o)||o.some(i=>!Number.isInteger(i)||i<0||i>5))throw Error();
 notes=n;ok=o;
}
async function init(){
 if(!code||!/^[\w-]{43}$/.test(code)){info('Lien de visionnage incomplet','Ouvrez le lien complet reçu par message, y compris la partie après le signe #.');return}
 try{
  key=await crypto.subtle.importKey('raw',unpack(code),'AES-GCM',false,['decrypt','encrypt']);
  const [collection,person]=await Promise.all([Vault.read(key,'collection.bin'),Vault.read(key,'identity.bin')]);
  ({files,brand}=collection);idn=person;
  cacheKey='review-'+b64(new Uint8Array(await crypto.subtle.digest('SHA-256',unpack(code)))).slice(0,20);
 }catch{info('Vidéos indisponibles','Vérifiez votre connexion et assurez-vous d’avoir ouvert le lien complet.',true);return}
 let first=false;
 if(incoming){
  try{await restore()}catch{info('Lien de retour incomplet','Demandez le lien complet ou consultez le texte joint au message.');return}
 }else{
  try{const saved=JSON.parse(localStorage.getItem(cacheKey)||'{}');notes=(saved.notes||[]).filter(validate);ok=(saved.ok||[]).filter(i=>Number.isInteger(i)&&i>=0&&i<6);drafts=saved.drafts||{};first=!localStorage.getItem(cacheKey+'-welcome')}catch{store=false;first=true}
 }
 document.title=brand+' · '+(incoming?'Retours':'Visionnage');
 $$('.tree').forEach(t=>t.src=idn.tree);$$('.word').forEach(t=>{t.src=idn.word;t.alt=brand});
 $('#hello').textContent=(incoming?'Retours de ':'Bienvenue, ')+idn.guest;
 $('#sender').textContent=incoming?'Sélectionnez un repère pour revoir le passage.':'Une sélection de '+idn.from;
 $('#welcomeTitle').textContent='Bienvenue, '+idn.guest;
 $('#letter').textContent='Voici les six montages '+brand+'. Vous pouvez me laisser un mot au moment précis qui vous intéresse.';
 $('#signature').textContent=idn.from;
 $('#byline').textContent=brand+'  ·  '+idn.from;
 $('#demoFrame').src=files[1].poster;
 $('#app').hidden=false;$('#lock').hidden=true;
 $('#entry').hidden=incoming;$('#guide').hidden=incoming;
 if(incoming){$('#share span').textContent='Copier les notes';$('#status').textContent='Lecture seule'}
 else remember();
 selectClip(incoming?(notes[0]?.[0]??ok[0]??0):0);
 if(first)tour();
 setupStream().catch(()=>sw=false);
}
function shareKey(){
 const controller=navigator.serviceWorker?.controller;
 if(!controller)return Promise.resolve(false);
 let channel=new MessageChannel();
 const ready=new Promise(resolve=>{channel.port1.onmessage=()=>resolve(true);setTimeout(()=>resolve(false),1700)});
 controller.postMessage({session,key,files:files.map(({i,bytes})=>({i,bytes}))},[channel.port2]);return ready;
}
async function setupStream(){
 if(!('serviceWorker'in navigator))return;
 navigator.serviceWorker.addEventListener('message',e=>{if(e.data?.renew===session)shareKey().catch(()=>{})});
 await navigator.serviceWorker.register('playback.js',{scope:'./'});
 await navigator.serviceWorker.ready;
 if(!navigator.serviceWorker.controller)await new Promise(resolve=>{navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true});setTimeout(resolve,1500)});
 sw=await shareKey();
 if(sw&&!started&&!v.getAttribute('src'))streamSrc();
}
function streamSrc(){v.preload='none';v.src='view-'+session+'-'+files[active].i+'.mp4'}
function selectClip(i,scroll=false){
 if(!files[i])return;
 const changed=active!==i||!v.poster;
 if(changed){
  openToken++;started=false;pending=null;clearTimeout(reminder);v.pause();v.removeAttribute('src');v.load();
  if(blobURL){URL.revokeObjectURL(blobURL);blobURL=''}
  active=i;v.poster=files[i].poster;v.setAttribute('aria-label',files[i].name);
  v.controls=false;$('#screen').classList.toggle('tall',files[i].tall);
  $('#start').hidden=false;$('#loading').hidden=true;
  if(sw)streamSrc();
  field.value=drafts[i]?.text||'';resize();$('#stamp').textContent=clock(drafts[i]?.ms||0);
 }
 const f=files[i];$('#part').textContent=hex(i+1)+' / 06   ·   '+f.detail;
 $('#current').textContent=f.name;
 $('#back').disabled=!i;$('#nextClip').disabled=i===files.length-1;
 paint();
 if(scroll)$('#screen').scrollIntoView({behavior:'instant',block:'start'});
}
function renderList(){
 const menu=$('#list');menu.replaceChildren();
 files.forEach((f,i)=>{
   const b=el('button','clip'),pic=el('span','pic'),im=el('img'),lab=el('span','label'),meta=el('span','meta');
   im.src=f.thumb;im.alt='';pic.append(im,el('time','',clock(Math.round(f.duration)*1000,false)));
   lab.append(el('strong','',f.name),el('span','description',f.detail));
   const count=notes.filter(n=>n[0]===i).length;
   if(count)meta.append(sym('bubble'),String(count));
   if(ok.includes(i))meta.append(sym('check'),'Validée');
   lab.append(meta);b.append(pic,lab);b.setAttribute('aria-current',i===active?'true':'false');
   b.onclick=()=>selectClip(i,matchMedia('(max-width:820px)').matches);menu.append(b);
 });
}
function paint(){
 renderList();
 const list=$('#notes');list.replaceChildren();
 const n=notes.filter(a=>a[0]===active).sort((a,b)=>a[1]-b[1]);
 $('#comments').hidden=!n.length&&!incoming;
 $('#noteHeading').textContent=n.length?('Commentaire'+(n.length>1?'s':'')+' ('+n.length+')'):(ok.includes(active)?'Vidéo validée':'Aucun commentaire');
 n.forEach(note=>{
  const line=el('div','row'),point=el('button','point',clock(note[1])),body=el('p','',note[2]);
  point.setAttribute('aria-label','Voir le passage à '+clock(note[1]));point.onclick=()=>jumpTo(note[1]);body.dir='auto';line.append(point,body);
  if(!incoming){
    const del=el('button','square');del.setAttribute('aria-label','Supprimer ce commentaire');del.append(sym('close'));del.onclick=()=>{if(confirm('Supprimer ce commentaire ?')){notes=notes.filter(n=>n!==note);remember();paint()}};line.append(del)
  }
  list.append(line);
 });
 const yes=ok.includes(active);
 $('#approve').setAttribute('aria-pressed',String(yes));$('#approve span').textContent=yes?'Validée':'Valider';
 $('#tip').textContent=field.value.trim()?'Le repère reste fixé pendant la saisie.':(notes.length||ok.length?'Pensez à envoyer vos retours à la fin.':'Touchez le champ pour mettre la vidéo en pause.');
}
function resize(){field.style.height='auto';field.style.height=Math.min(130,field.scrollHeight)+'px';$('#save').disabled=!field.value.trim()}
function pin(){v.pause();if(!drafts[active])drafts[active]={ms:currentMS(),text:''};$('#stamp').textContent=clock(drafts[active].ms)}
function stamp(){if(!drafts[active])$('#stamp').textContent=clock(currentMS())}
field.addEventListener('focus',pin);
field.onblur=()=>{if(!field.value.trim()){delete drafts[active];stamp();remember()}};
field.oninput=()=>{if(!drafts[active])pin();drafts[active].text=field.value;resize();remember();$('#tip').textContent='Le repère reste fixé pendant la saisie.'};
function saveDraft(i){
 let n=drafts[i];
 if(!n?.text?.trim())return false;
 notes.push([i,n.ms,n.text.trim()]);delete drafts[i];ok=ok.filter(j=>j!==i);
 if(i===active){field.value='';field.blur();resize();stamp()}
 remember();paint();return true;
}
$('#noteForm').onsubmit=e=>{e.preventDefault();if(saveDraft(active))notice('Commentaire ajouté à vos retours')};
$('#approve').onclick=()=>{v.pause();if(field.value.trim())saveDraft(active);if(ok.includes(active))ok=ok.filter(i=>i!==active);else ok.push(active);remember();paint()};
$('#back').onclick=()=>selectClip(active-1);
$('#nextClip').onclick=()=>selectClip(active+1);
$('#jump').onclick=()=>$('#films').scrollIntoView({block:'start'});
function loading(t){$('#start').hidden=true;$('#loading').hidden=false;$('#loaderText').textContent=t;$('#loadAgain').hidden=true}
function fail(){loading('Lecture interrompue. Vérifiez votre connexion.');$('#loadAgain').hidden=false}
function scrub(){
 if(pending===null||!v.readyState)return;
 v.currentTime=Math.min(pending/1000,Math.max(0,v.duration-.001));
 pending=null;v.pause();v.controls=true;$('#loading').hidden=true;stamp();
}
function play(){
 const token=openToken;v.controls=true;
 const p=v.play();
 if(p)p.catch(e=>{
  if(token!==openToken||e.name==='AbortError')return;
  if(e.name==='NotAllowedError'){v.controls=false;$('#loading').hidden=true;$('#start').hidden=false}
  else if(!v.error)fail();
 });
}
async function loadWhole(auto){
 const token=++openToken;
 v.removeAttribute('src');v.load();v.controls=false;
 loading('Chargement…');
 try{
   const src=await Vault.whole(key,files[active],pct=>{if(token===openToken)loading('Chargement · '+pct+' %')});
   if(token!==openToken){URL.revokeObjectURL(src);return}
   if(blobURL)URL.revokeObjectURL(blobURL);
   blobURL=src;v.preload='auto';v.src=src;
   if(auto)play();else v.load();
 }catch{if(token===openToken)fail()}
}
function startVideo(){
 started=true;pending=null;loading('Chargement…');
 if(!v.getAttribute('src')){loadWhole(true);return}
 play();
}
function jumpTo(ms){
 v.pause();pending=ms;$('#screen').scrollIntoView({block:'nearest'});started=true;
 if(v.readyState)scrub();
 else if(v.getAttribute('src')){loading('Chargement…');v.preload='auto';v.load()}
 else loadWhole(false);
}
$('#start').onclick=startVideo;
$('#loadAgain').onclick=()=>loadWhole(pending===null);
v.onloadedmetadata=scrub;
v.onplaying=()=>{$('#start').hidden=true;$('#loading').hidden=true;v.controls=true;if(!field.value.trim()){delete drafts[active];field.blur()}};
v.onpause=stamp;v.ontimeupdate=stamp;v.onseeked=stamp;
v.onerror=()=>{if(!started||!v.getAttribute('src'))return;if(!blobURL){sw=false;loadWhole(pending===null)}else fail()};
function summary(){
 const panel=$('#summary');panel.replaceChildren();
 let lines=[brand+' · Retours de '+idn.guest];
 files.forEach((f,i)=>{
  const group=notes.filter(n=>n[0]===i).sort((a,b)=>a[1]-b[1]);
  if(!group.length&&!ok.includes(i))return;
  let title=hex(i+1)+' · '+f.name+(ok.includes(i)?' ✓ Validée':'');
  const row=el('div','reviewRow');row.append(el('strong','',title));
  lines.push('',title);
  for(const n of group){const t=clock(n[1])+'  '+n[2];lines.push(t);row.append(el('span','',t))}
  panel.append(row);
 });
 return lines.join('\n');
}
async function copyText(text){
 try{await navigator.clipboard.writeText(text);if(out.open)out.close();notice('Message copié. Collez-le dans votre conversation.')}
 catch{
   const m=$('#manual');m.value=text;m.hidden=false;
   if(!out.open){$('#sendTitle').textContent='Copier les notes';$('#handoff').hidden=true;out.showModal()}
   m.focus();m.select();m.setSelectionRange(0,m.value.length);$('#privacy').textContent='Copiez le texte sélectionné puis collez-le dans la conversation.';
 }
}
$('#share').onclick=async()=>{
 v.pause();
 if(incoming){await copyText(summary());return}
 files.forEach((_,i)=>saveDraft(i));
 const count=notes.length+ok.length;
 $('#manual').hidden=true;$('#handoff').hidden=!count;
 $('#sendDesc').textContent=count?'Partagez ce récapitulatif avec '+idn.from+' dans votre conversation.':'Ajoutez un commentaire ou validez une vidéo avant l’envoi.';
 $('#privacy').textContent=count?'Le lien contient les vidéos et vos retours. Envoyez-le uniquement à '+idn.from+'.':'';
 reportText=summary();reportURL='';
 $('#sendReport').disabled=true;$('#copy').disabled=true;
 out.showModal();
 if(!count)return;
 try{reportURL=await snapshot();if(reportURL.length>6500)reportURL=''}catch{}
 if(!reportURL)$('#privacy').textContent='Vos remarques et leurs repères seront envoyés en texte.';
 $('#sendReport').disabled=false;$('#copy').disabled=false;
 $('#sendReport').hidden=typeof navigator.share!=='function';
};
function message(){return reportText+(reportURL?'\n\nRevoir les passages\n'+reportURL:'')}
$('#sendReport').onclick=async()=>{
 try{
  const payload=reportURL?{title:brand+' · Retours',text:reportText,url:reportURL}:{text:reportText};
  await navigator.share(payload);out.close();
 }catch(e){if(e.name!=='AbortError')await copyText(message())}
};
$('#copy').onclick=()=>copyText(message());
$('#dismiss').onclick=()=>out.close();
function tour(){
 v.pause();animateToken++;const token=animateToken;
 const cursor=$('.pointer'),pulse=$('#ripple'),stage=$('#demo'),text=$('#instruction');
 welcome.showModal();welcome.scrollTop=0;$('#enter').focus({preventScroll:true});
 function step(i,caption){text.textContent=caption;$$('.steps i').forEach((node,j)=>node.classList.toggle('active',j===i))}
 const after=(time,fn)=>setTimeout(()=>{if(token===animateToken&&welcome.open)fn()},time);
 const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
 const point=(target,x=.5,y=.5)=>{
  const a=$(target).getBoundingClientRect(),b=stage.getBoundingClientRect();
  return [a.x-b.x+a.width*x-3,a.y-b.y+a.height*y-3];
 };
 function move(target,x,y){
  let [a,b]=point(target,x,y);cursor.style.transform='translate('+a+'px,'+b+'px)';
  pulse.style.left=a-6+'px';pulse.style.top=b-6+'px';
 }
 function click(){pulse.animate([{opacity:1,transform:'scale(0.4)'},{opacity:0,transform:'scale(2.3)'}],{duration:410})}
 $('.pause').classList.remove('paused');$('#demoNote').textContent='Votre commentaire…';$('#demoSaved').textContent='';
 $('.mock').style.borderColor='';$('#mockSend').style.background='';$('#mockPlus').style.background='';
 cursor.hidden=reduced;cursor.style.display=reduced?'none':'';cursor.style.transition='none';
 step(0,'1. Mettez la vidéo en pause.');
 move('#stage',.8,.72);
 if(reduced){text.textContent='Pause, commentaire, puis « Envoyer mes retours ».';$('#demoNote').textContent='Couper ce plan';return}
 after(120,()=>{cursor.style.transition='transform .62s cubic-bezier(.34,.03,.2,1)';move('.pause')});
 after(830,()=>{click();$('.pause').classList.add('paused')});
 after(1540,()=>{step(1,'2. Écrivez un mot et touchez le +.');move('.mock',.39,.45)});
 after(2200,()=>{click();$('.mock').style.borderColor='#a05d41';$('#demoNote').textContent=''});
 const sample='Couper ce plan';
 Array.from(sample).forEach((c,i)=>after(2270+i*47,()=>$('#demoNote').textContent+=c));
 after(3100,()=>move('#mockPlus'));
 after(3780,()=>{click();$('#mockPlus').style.background='#482516';$('#demoSaved').textContent='1 note ajoutée';$('.mock').style.borderColor=''});
 after(4280,()=>{step(2,'3. Envoyez vos retours à '+idn.from+'.');move('#mockSend',.72,.32)});
 after(5000,()=>{click();$('#mockSend').style.background='#4a3029'});
 after(5900,()=>{cursor.style.display='none';text.textContent='Les repères sont ajoutés automatiquement.'});
}
$('#guide').onclick=tour;
$('#enter').onclick=$('#skip').onclick=()=>welcome.close();
welcome.onclose=()=>{animateToken++;try{localStorage.setItem(cacheKey+'-welcome','1')}catch{}};
window.addEventListener('hashchange',()=>location.reload());
init().catch(()=>info('Ouverture impossible','Rouvrez le lien dans Safari ou Chrome.',true));
