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
const trial=returns==='check'||returns==='check-view';
const live=returns==='live'||returns==='check-view';
const incoming=!!returns&&returns!=='check';
let sync,syncState='connecting',lastWaiting=0,legacy=[],oldKey;
function notice(text){let t=$('#toast');t.textContent=text;t.hidden=false;clearTimeout(timer);timer=setTimeout(()=>t.hidden=true,3200)}
function info(head,body,retry=false){$('#lockTitle').textContent=head;$('#lockInfo').textContent=body;$('#retry').hidden=!retry}
$('#retry').onclick=()=>location.reload();
function remember(){
 if(incoming)return;
 try{localStorage.setItem(cacheKey,JSON.stringify({drafts}))}catch{store=false}
}
function connection(state,count,durable){
 const s=$('#connection'),done=state==='live';
 const interrupted=state==='offline'||state==='full';
 s.hidden=false;s.dataset.state=state;$('#retrySync').hidden=!interrupted;
 let t=state==='connecting'?'Connecting…':state==='saving'?'Syncing…':state==='full'?'Storage full · Use Notes for a backup.':state==='offline'?'Connection lost · Retrying…':live?'Live · Updates automatically':'Synced with '+idn.from;
 if(interrupted&&count)t=(durable?'Saved on this device only':'Keep this page open')+(state==='full'?' · Use Notes for a backup.':' · Retrying…');
 if(!durable&&count&&!interrupted)t='Syncing · Keep this page open';
 if(done&&lastWaiting&&!live)notice('Feedback synced');
 if(trial)t='Test review · '+t;
 if($('#status').textContent!==t)$('#status').textContent=t;
 if(out.open&&!incoming)$('#sendDesc').textContent=noteDescription(state);
 syncState=state;lastWaiting=count;
}
function noteDescription(s){
 return !notes.length&&!ok.length?'Comments and approvals will appear here.':s==='live'?'Your feedback has synced with '+idn.from+'. No need to send a separate message.':'Waiting to sync. You can keep a backup copy here.';
}
function beginSync(){
 sync=ReviewSync({secret:code,space:cacheKey,trial,readOnly:live,validate,status:connection,
  update:(n,o)=>{notes=n;ok=o;paint();if(out.open&&!incoming)refreshSummary()}});
 $('#retrySync').onclick=()=>sync.refresh();
 sync.start().catch(()=>connection('offline',0,true));
}
function migration(){
 if(!legacy.length||incoming)return;
 const dialog=$('#migrate');
 $('#mBody').textContent='This browser has feedback saved before automatic sharing was available. Include it in the review with '+idn.from+'? Drafts stay on this device.';
 const later=el('button','','Review previous feedback');later.id='localOnly';later.hidden=true;$('#entry').append(later);
 later.onclick=()=>dialog.showModal();
 $('#mWait').onclick=()=>dialog.close();
 dialog.onclose=()=>{later.hidden=!legacy.length};
 $('#mShare').onclick=async()=>{
   const b=$('#mShare');b.disabled=true;
   try{
     await sync.importLegacy(legacy);
     localStorage.setItem(oldKey+'-included','1');legacy=[];
     dialog.close();
   }catch{notice('Could not save. Please try again.')}finally{b.disabled=false}
 };
 if(welcome.open)welcome.addEventListener('close',()=>dialog.showModal(),{once:true});
 else dialog.showModal();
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
 if(!code||!/^[\w-]{43}$/.test(code)){info('Incomplete review link','Open the full link from your message, including everything after the #.');return}
 try{
  key=await crypto.subtle.importKey('raw',unpack(code),'AES-GCM',false,['decrypt','encrypt']);
  const [collection,person]=await Promise.all([Vault.read(key,'collection.bin?v=en1'),Vault.read(key,'identity.bin')]);
  ({files,brand}=collection);idn=person;
  cacheKey='review-'+b64(new Uint8Array(await crypto.subtle.digest('SHA-256',unpack(code)))).slice(0,20);
 }catch{info('Videos unavailable','Check your connection and make sure you opened the full link.',true);return}
 let first=false;
 oldKey=cacheKey;
 cacheKey+=trial?'-qa':'-live';
 if(incoming&&!live){
  try{await restore()}catch{info('Incomplete feedback link','Ask for the full link or read the notes in the message.');return}
 }else if(!incoming){
  try{
   const prior=trial?{}:JSON.parse(localStorage.getItem(oldKey)||'{}');
   const saved=JSON.parse(localStorage.getItem(cacheKey)||'null')||prior;
   drafts=saved.drafts||{};
   first=!localStorage.getItem(cacheKey+'-welcome-en');
   if(!trial&&!localStorage.getItem(oldKey+'-included')){
     legacy=[...(prior.notes||[]).filter(validate).map(n=>['note',n]),...(prior.ok||[]).filter(i=>Number.isInteger(i)&&i>=0&&i<6).map(i=>['ok',i,true])];
   }
  }catch{store=false;first=true}
 }
 document.title=brand+' · '+(incoming?'Feedback':'Video review');
 $$('.tree').forEach(t=>t.src=idn.tree);$$('.word').forEach(t=>{t.src=idn.word;t.alt=brand});
 $('#hello').textContent=(trial?'Test · ':'')+(incoming?'Feedback from ':'Welcome, ')+idn.guest;
 $('#sender').textContent=incoming?'Tap a timestamp to jump to that moment.':'Prepared by '+idn.from;
 $('#welcomeTitle').textContent='Welcome, '+idn.guest;
 $('#letter').textContent='I’d love your thoughts on these six '+brand+' videos. Pause and tap + to share a note with me. Comments and approvals sync automatically.';
 $('#signature').textContent=idn.from;
 $('#byline').textContent=brand+'  ·  '+idn.from;
 $('#demoFrame').src=files[1].poster;
 $('#app').hidden=false;$('#lock').hidden=true;
 $('#entry').hidden=incoming;$('#guide').hidden=incoming;
 if(incoming){$('#share span').textContent='Copy notes';$('#security').textContent='Read only · Encrypted review'}
 else {remember();$('#entry').append($('#connection'))}
 selectClip(incoming?(notes[0]?.[0]??ok[0]??0):0);
 if(first)tour();
 if(!incoming||live){beginSync();migration()}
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
   if(ok.includes(i))meta.append(sym('check'),'Approved');
   lab.append(meta);b.append(pic,lab);b.setAttribute('aria-current',i===active?'true':'false');
   b.onclick=()=>selectClip(i,matchMedia('(max-width:820px)').matches);menu.append(b);
 });
}
function paint(){
 renderList();
 const list=$('#notes');list.replaceChildren();
 if(live){
   const count=notes.length;
   $('#comments').hidden=false;
   $('#noteHeading').textContent=count+' comment'+(count===1?'':'s')+' · '+ok.length+' of 6 approved';
   $('#sender').textContent='Read only · Tap a timestamp to jump to the moment.';
   $('#share').disabled=!count&&!ok.length;
   if(!count&&!ok.length)list.append(el('p','empty','New feedback will appear here automatically.'));
   files.forEach((f,i)=>{
     const group=notes.filter(n=>n[0]===i).sort((a,b)=>a[1]-b[1]);
     if(!group.length&&!ok.includes(i))return;
     const head=el('button','liveGroup',hex(i+1)+' · '+f.name+(ok.includes(i)?'   ✓ Approved':''));
     head.onclick=()=>selectClip(i,true);list.append(head);
     group.forEach(n=>{
       const row=el('div','row'),point=el('button','point',clock(n[1])),body=el('p','',n[2]);
       body.dir='auto';point.onclick=()=>{selectClip(i);jumpTo(n[1])};
       point.setAttribute('aria-label','Jump to '+clock(n[1])+' in '+f.name);row.append(point,body);list.append(row);
     });
   });return;
 }
 const n=notes.filter(a=>a[0]===active).sort((a,b)=>a[1]-b[1]);
 $('#comments').hidden=!n.length&&!incoming;
 $('#noteHeading').textContent=n.length?('Comment'+(n.length>1?'s':'')+' ('+n.length+')'):(ok.includes(active)?'Video approved':'No comments yet');
 n.forEach(note=>{
  const line=el('div','row'),point=el('button','point',clock(note[1])),body=el('p','',note[2]);
  point.setAttribute('aria-label','Jump to '+clock(note[1]));point.onclick=()=>jumpTo(note[1]);body.dir='auto';line.append(point,body);
  if(!incoming){
    const del=el('button','square');del.setAttribute('aria-label','Delete comment');del.append(sym('close'));del.onclick=()=>{if(confirm('Remove this comment from the shared review?'))sync.add(['delete',note.uid])};line.append(del)
  }
  list.append(line);
 });
 const yes=ok.includes(active);
 $('#approve').setAttribute('aria-pressed',String(yes));$('#approve span').textContent=yes?'Approved':'Approve';
 $('#tip').textContent=field.value.trim()?'Tap + to share at this timestamp.':'Comments and approvals sync automatically.';
}
function resize(){field.style.height='auto';field.style.height=Math.min(130,field.scrollHeight)+'px';$('#save').disabled=!field.value.trim()}
function pin(){v.pause();if(!drafts[active])drafts[active]={ms:currentMS(),text:''};$('#stamp').textContent=clock(drafts[active].ms)}
function stamp(){if(!drafts[active])$('#stamp').textContent=clock(currentMS())}
field.addEventListener('focus',pin);
field.onblur=()=>{if(!field.value.trim()){delete drafts[active];stamp();remember()}};
field.oninput=()=>{if(!drafts[active])pin();drafts[active].text=field.value;resize();remember();$('#tip').textContent=store?'Tap + to share at this timestamp.':'Draft unsaved. Tap + to share.'};
function saveDraft(i){
 let n=drafts[i];
 if(!n?.text?.trim())return false;
 if(!sync?.add(['note',[i,n.ms,n.text.trim()]])){notice('Could not add this comment. Check the timestamp and text.');return false}
 delete drafts[i];
 if(i===active){field.value='';field.blur();resize();stamp()}
 remember();paint();return true;
}
$('#noteForm').onsubmit=e=>{e.preventDefault();if(!incoming)saveDraft(active)};
$('#approve').onclick=()=>{if(incoming)return;v.pause();sync.add(['ok',active,!ok.includes(active)])};
$('#back').onclick=()=>selectClip(active-1);
$('#nextClip').onclick=()=>selectClip(active+1);
$('#jump').onclick=()=>$('#films').scrollIntoView({block:'start'});
function loading(t){$('#start').hidden=true;$('#loading').hidden=false;$('#loaderText').textContent=t;$('#loadAgain').hidden=true}
function fail(){loading('Playback stopped. Check your connection.');$('#loadAgain').hidden=false}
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
 loading('Loading…');
 try{
   const src=await Vault.whole(key,files[active],pct=>{if(token===openToken)loading('Loading · '+pct+'%')});
   if(token!==openToken){URL.revokeObjectURL(src);return}
   if(blobURL)URL.revokeObjectURL(blobURL);
   blobURL=src;v.preload='auto';v.src=src;
   if(auto)play();else v.load();
 }catch{if(token===openToken)fail()}
}
function startVideo(){
 started=true;pending=null;loading('Loading…');
 if(!v.getAttribute('src')){loadWhole(true);return}
 play();
}
function jumpTo(ms){
 v.pause();pending=ms;$('#screen').scrollIntoView({block:'nearest'});started=true;
 if(v.readyState)scrub();
 else if(v.getAttribute('src')){loading('Loading…');v.preload='auto';v.load()}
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
 let lines=[brand+' · Feedback from '+idn.guest];
 files.forEach((f,i)=>{
  const group=notes.filter(n=>n[0]===i).sort((a,b)=>a[1]-b[1]);
  if(!group.length&&!ok.includes(i))return;
  let title=hex(i+1)+' · '+f.name+(ok.includes(i)?' ✓ Approved':'');
  const row=el('div','reviewRow');row.append(el('strong','',title));
  lines.push('',title);
  for(const n of group){const t=clock(n[1])+'  '+n[2];lines.push(t);row.append(el('span','',t))}
  panel.append(row);
 });
 return lines.join('\n');
}
async function copyText(text){
 try{await navigator.clipboard.writeText(text);if(out.open)out.close();notice('Copied')}
 catch{
   const m=$('#manual');m.value=text;m.hidden=false;
   if(!out.open){$('#sendTitle').textContent='Copy notes';$('#handoff').hidden=true;out.showModal()}
   m.focus();m.select();m.setSelectionRange(0,m.value.length);$('#privacy').textContent='Copy the selected text and paste it in your chat.';
 }
}
$('#share').onclick=async()=>{
 v.pause();
 if(incoming){await copyText(summary());return}
 if(legacy.length){$('#localOnly').click();return}
 out.showModal();refreshSummary();
};
let reportVersion=0;
async function refreshSummary(){
 const token=++reportVersion;
 const count=notes.length+ok.length;
 $('#manual').hidden=true;$('#handoff').hidden=!count;
 $('#sendDesc').textContent=noteDescription(syncState);
 $('#privacy').textContent=count?'A backup link gives access to the videos and notes. Keep it private.':'';
 reportText=summary();reportURL='';
 $('#sendReport').disabled=true;$('#copy').disabled=true;
 if(!count)return;
 let url='';
 try{url=await snapshot();if(url.length>6500)url=''}catch{}
 if(reportVersion!==token)return;
 reportURL=url;
 if(!reportURL)$('#privacy').textContent='Your backup will contain the comments and timestamps as text.';
 $('#copy').textContent=reportURL?'Copy a backup link':'Copy notes';
 $('#sendReport').disabled=false;$('#copy').disabled=false;
 $('#sendReport').hidden=typeof navigator.share!=='function'||trial;
}
function message(){return reportText+(reportURL?'\n\nOpen the review\n'+reportURL:'')}
$('#sendReport').onclick=async()=>{
 try{
  const payload=reportURL?{title:brand+' · Feedback',text:reportText,url:reportURL}:{text:reportText};
  await navigator.share(payload);out.close();
 }catch(e){if(e.name!=='AbortError')await copyText(message())}
};
$('#copy').onclick=()=>copyText(reportURL||reportText);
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
 $('.pause').classList.remove('paused');$('#demoNote').textContent='Add a comment…';$('#demoSaved').textContent='';
 $('.mock').style.borderColor='';$('#mockSend').classList.remove('done');$('#mockPlus').style.background='';
 cursor.hidden=reduced;cursor.style.display=reduced?'none':'';cursor.style.transition='none';
 step(0,'1. Pause at the moment you want.');
 move('#stage',.8,.72);
 if(reduced){text.textContent='Pause, type and tap +. Your note syncs automatically.';$('#demoNote').textContent='Trim this shot';return}
 after(120,()=>{cursor.style.transition='transform .62s cubic-bezier(.34,.03,.2,1)';move('.pause')});
 after(830,()=>{click();$('.pause').classList.add('paused')});
 after(1540,()=>{step(1,'2. Type a note and tap +.');move('.mock',.39,.45)});
 after(2200,()=>{click();$('.mock').style.borderColor='#a05d41';$('#demoNote').textContent=''});
 const sample='Trim this shot';
 Array.from(sample).forEach((c,i)=>after(2270+i*47,()=>$('#demoNote').textContent+=c));
 after(3100,()=>move('#mockPlus'));
 after(3780,()=>{click();$('#mockPlus').style.background='#482516';$('#demoSaved').textContent='1 note added';$('.mock').style.borderColor=''});
 after(4250,()=>{cursor.style.display='none';step(2,'3. Your note syncs automatically.');$('#mockSend').classList.add('done')});
 after(5550,()=>{text.textContent='Tap + to share. Drafts stay on your device.'});
}
$('#guide').onclick=tour;
$('#enter').onclick=$('#skip').onclick=()=>welcome.close();
welcome.onclose=()=>{animateToken++;try{localStorage.setItem(cacheKey+'-welcome-en','1')}catch{}};
window.addEventListener('hashchange',()=>location.reload());
init().catch(()=>info('Unable to open the review','Open the link in Safari or Chrome.',true));
