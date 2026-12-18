'use strict';
importScripts('vault.js');
self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
const sessions=new Map();
self.addEventListener('message',e=>{
 if(!e.data?.session||!e.source?.url.startsWith(self.registration.scope))return;
 sessions.set(e.data.session,{key:e.data.key,files:e.data.files});
 if(sessions.size>12)sessions.delete(sessions.keys().next().value);
 if(e.ports[0])e.ports[0].postMessage('ok');
});
self.addEventListener('fetch',e=>{
 const url=new URL(e.request.url);
 if(!url.href.startsWith(self.registration.scope))return;
 const m=url.href.slice(self.registration.scope.length).match(/^view-([a-f0-9]+)-([1-6])\.mp4$/);
 if(!m)return;
 e.respondWith((async()=>{
   let job=sessions.get(m[1]);
   if(!job){
     const client=await clients.get(e.clientId);
     if(client?.url.startsWith(self.registration.scope)){
       client.postMessage({renew:m[1]});
       for(let t=0;t<15&&!job;t++){await new Promise(done=>setTimeout(done,50));job=sessions.get(m[1])}
     }
   }
   if(!job)return new Response('',{status:503});
   return Vault.serve(e.request,job.key,job.files[Number(m[2])-1]);
 })());
});
