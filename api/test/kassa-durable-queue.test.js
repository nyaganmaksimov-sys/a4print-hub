import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../../kassa/db.js',import.meta.url),'utf8');
function fixture(){
 let tx,request,ready;
 const db={transaction(){tx={objectStore(){return {put(){request={};ready();return request},delete(){request={};ready();return request}}}};return tx}};
 const started=new Promise(resolve=>{ready=resolve});
 const context={window:{},indexedDB:{open(){const r={result:db};queueMicrotask(()=>r.onsuccess());return r}}};
 vm.runInNewContext(source,context);
 return {DB:context.window.A4KassaDB,started,tx:()=>tx,request:()=>request};
}
for(const method of ['put','del']){
 test(method+' waits for transaction commit',async()=>{
  const f=fixture();let settled=false;
  const p=f.DB[method]('queue',{id:'demo'}).then(()=>{settled=true});
  await f.started;f.request().onsuccess?.();await Promise.resolve();assert.equal(settled,false);
  f.tx().oncomplete();await p;assert.equal(settled,true);
 });
 test(method+' rejects a late transaction abort',async()=>{
  const f=fixture();const p=f.DB[method]('queue',{id:'demo'});const rejected=assert.rejects(p,/aborted/);
  await f.started;f.request().onsuccess?.();f.tx().onabort();await rejected;
 });
}
