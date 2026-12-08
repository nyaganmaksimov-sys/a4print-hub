import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../src/pos-sale-idempotency.js',import.meta.url),'utf8');
// Execute the real reservation function with deterministic in-memory dependencies.
// No production credentials, network requests or financial writes.
const code=source.slice(source.indexOf('async function reserve('),source.indexOf('async function saveUnknown('));
function fixture(existing,recovered=null){
  let inserts=0,updates=0;
  const query={select(){return this},eq(){return this},maybeSingle:async()=>({data:existing,error:null}),insert:async()=>{inserts++;return {error:null}},update(){updates++;throw new Error('Unexpected replay')}};
  const context={service:{from:()=>query},organizationId:async()=> 'org',reconcile:async()=>recovered,Date};
  vm.createContext(context);
  const reserve=vm.runInContext(code+'\nreserve',context);
  return {run:()=>reserve({},'operation-123'),writes:()=>({inserts,updates})};
}
test('new sale can be reserved exactly once',async()=>{
  const f=fixture(null);assert.equal((await f.run()).proceed,true);assert.equal(f.writes().inserts,1);
});
test('existing synced sale returns cached response',async()=>{
  const f=fixture({status:'SYNCED',response_json:{success:true}});assert.equal((await f.run()).cached.success,true);assert.equal(f.writes().updates,0);
});
test('external match recovers without new write',async()=>{
  const f=fixture({status:'UNKNOWN',updated_at:'2020-01-01'},{success:true});assert.equal((await f.run()).cached.success,true);assert.equal(f.writes().updates,0);
});
for(const status of ['UNKNOWN','PROCESSING','SYNCED']){
  test('old '+status+' without confirmed match cannot replay',async()=>{
    const f=fixture({status,updated_at:'2020-01-01'});const r=await f.run();assert.equal(r.proceed,false);assert.equal(r.review,true);assert.equal(f.writes().updates,0);assert.equal(f.writes().inserts,0);
  });
}
test('recent processing remains busy',async()=>{
  const f=fixture({status:'PROCESSING',updated_at:new Date().toISOString()});assert.equal((await f.run()).busy,true);assert.equal(f.writes().updates,0);
});
