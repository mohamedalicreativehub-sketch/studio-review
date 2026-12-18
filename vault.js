'use strict';
const Vault = (()=>{
 const CHUNK=1048576, TAG=28, seen=new Map();
 const decrypt=async (key,block)=>new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:block.subarray(0,12)},key,block.subarray(12)));
 const read=async(key,url)=>{
   const r=await fetch(url);
   if(!r.ok)throw Error('Unavailable');
   return JSON.parse(new TextDecoder().decode(await decrypt(key,new Uint8Array(await r.arrayBuffer()))));
 };
 async function part(key,file,n){
   const path='reel'+file.i+'.bin',id=path+'/'+n;
   if(seen.has(id))return seen.get(id);
   const job=(async()=>{
     const start=n*(CHUNK+TAG),end=start+Math.min(CHUNK,file.bytes-n*CHUNK)+TAG-1;
     const r=await fetch(path,{headers:{Range:'bytes='+start+'-'+end}});
     if(!r.ok)throw Error('Unavailable');
     const block=new Uint8Array(await r.arrayBuffer());
     if(r.status===200 && block.length>end+1 || (r.status===200 && start>0)){
       for(let i=0;i<Math.ceil(file.bytes/CHUNK);i++){
         if(i===n)continue;
         const s=i*(CHUNK+TAG);
         const bytes=block.slice(s,s+CHUNK+TAG);
         if(!seen.has(path+'/'+i))seen.set(path+'/'+i,Promise.resolve(bytes));
       }
     }
     return r.status===200?block.slice(start,end+1):block;
   })();
   seen.set(id,job);
   try{const b=await job;while(seen.size>24)seen.delete(seen.keys().next().value);return b}
   catch(e){seen.delete(id);throw e}
 }
 async function whole(key,file,progress){
   const r=await fetch('reel'+file.i+'.bin');
   if(!r.ok)throw Error('Unavailable');
   const parts=[],total=file.bytes+TAG*Math.ceil(file.bytes/CHUNK);
   const encrypted=new Uint8Array(total);
   let sofar=0;
   if(r.body?.getReader){
     const reader=r.body.getReader();
     while(true){const {done,value}=await reader.read();if(done)break;encrypted.set(value,sofar);sofar+=value.length;progress(Math.floor(sofar/total*100))}
   }else encrypted.set(new Uint8Array(await r.arrayBuffer()));
   for(let i=0;i<total;i+=CHUNK+TAG)parts.push(await decrypt(key,encrypted.subarray(i,i+CHUNK+TAG)));
   return URL.createObjectURL(new Blob(parts,{type:'video/mp4'}));
 }
 async function serve(req,key,file){
   const size=file.bytes,range=req.headers.get('Range'),m=range?.match(/^bytes=(\d*)-(\d*)$/);
   const start=m?(m[1]?Number(m[1]):Math.max(0,size-Number(m[2]))):0;
   const end=m&&m[1]&&m[2]?Math.min(size-1,Number(m[2])):size-1;
   if(start>=size||end<start||!Number.isSafeInteger(start))return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+size}});
   const headers={'Content-Type':'video/mp4','Content-Length':String(end-start+1),'Accept-Ranges':'bytes','Cache-Control':'private, no-store'};
   if(m)headers['Content-Range']='bytes '+start+'-'+end+'/'+size;
   let at=start,cancelled=false;
   const stream=new ReadableStream({
     async pull(controller){
       const n=Math.floor(at/CHUNK);
       const bytes=await decrypt(key,await part(key,file,n));
       if(cancelled)return;
       const len=Math.min(end-at+1,bytes.length-at%CHUNK);
       if(len<=0)throw Error('Invalid data');
       controller.enqueue(bytes.subarray(at%CHUNK,at%CHUNK+len));
       at+=len;if(at>end)controller.close();
     },
     cancel(){cancelled=true}
   });
   return new Response(req.method==='HEAD'?null:stream,{headers,status:m?206:200});
 }
 return {read,serve,whole};
})();
