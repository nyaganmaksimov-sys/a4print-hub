import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
for(const kind of ['return','cash-operation']){
 const source=readFileSync(new URL('../src/pos-'+kind+'-idempotency.js',import.meta.url),'utf8');
 const code=source.slice(source.indexOf('async function reserve('),source.indexOf('if(!globalThis.fetch.'));
 function fixture(existing,found=null,lookupError=false){
  let inserts=0,updates=0;
  const query={select(){return this},eq(){return this},maybeSingle:async()=>({data:existing,error:null}),insert:async()=>{inserts++;return {error:null}},update(){updates++;throw Error('unexpected replay')}};
  const lookup=async()=>{if(lookupError)throw Error('network unavailable');return found};
  const ctx={service:{from:()=>query},organizationId:async()=> 'org',findMoySkladReturn:lookup,findMoySkladOperation:lookup,ensureHubReturn:async()=>({id:'hub'}),replayBody:()=>({success:true}),saveSynced:async()=>{},Date};
  vm.createContext(ctx);
  const reserve=vm.runInContext(code+'\nreserve',ctx);
  return {run:()=>reserve({},'operation-123',kind==='return'?{}:'CASH_IN'),writes:()=>({inserts,updates})};
 }
 const existing=(status,updated_at='2020-01-01')=>({status,updated_at,operation_type:'CASH_IN'});
 test(kind+' new reservation',async()=>{const f=fixture(null);assert.equal((await f.run()).proceed,true);assert.equal(f.writes().inserts,1)});
 test(kind+' cached result',async()=>{const f=fixture({...existing('SYNCED'),response_json:{success:true}});assert.equal((await f.run()).cached.success,true)});
 test(kind+' confirmed external document',async()=>{const f=fixture(existing('UNKNOWN'),{id:'external'});assert.equal((await f.run()).cached.success,true);assert.equal(f.writes().updates,0)});
 for(const status of ['UNKNOWN','PROCESSING','SYNCED'])test(kind+' blocks stale '+status,async()=>{const f=fixture(existing(status));const r=await f.run();assert.equal(r.review,true);assert.equal(r.proceed,false);assert.equal(f.writes().inserts,0);assert.equal(f.writes().updates,0)});
 test(kind+' recent operation busy',async()=>{const f=fixture(existing('PROCESSING',new Date().toISOString()));assert.equal((await f.run()).busy,true)});
 test(kind+' failed lookup cannot replay',async()=>{const f=fixture(existing('UNKNOWN'),null,true);if(kind==='return')await assert.rejects(f.run(),/network unavailable/);else assert.equal((await f.run()).review,true);assert.equal(f.writes().updates,0);assert.equal(f.writes().inserts,0)});
}
