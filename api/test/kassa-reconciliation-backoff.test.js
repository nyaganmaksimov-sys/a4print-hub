import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const s=readFileSync(new URL('../../kassa/queue-recovery.js',import.meta.url),'utf8');
const code=s.slice(s.indexOf('  function queueRetryDue('),s.indexOf('  // Never allow'));
const {queueRetryDue:due,queueRetryFailure:fail}=vm.runInNewContext(code+'\n({queueRetryDue,queueRetryFailure})');
const sale={id:'original',stage:'queued',items:[{id:'item',qty:1}],tries:0};
test('new sale immediately eligible',()=>assert.equal(due(sale,1000),true));
test('review preserves identity payload and stage',()=>{
 const r=fail(sale,{code:'SALE_RECONCILIATION_REQUIRED'},1000);
 assert.equal(r.id,sale.id);assert.equal(r.items,sale.items);assert.equal(r.stage,'queued');assert.equal(r.reconciliation_required,true);
 assert.equal(r.next_sync_at,301000);assert.equal(due(r,300999),false);assert.equal(due(r,301000),true);
});
test('review persists through later network error',()=>{const r=fail({...sale,reconciliation_required:true},new Error('offline'),1000);assert.equal(r.reconciliation_required,true);assert.equal(r.next_sync_at,301000)});
test('ordinary failures use capped backoff',()=>{assert.equal(fail(sale,new Error('offline'),1000).next_sync_at,16000);assert.equal(fail({...sale,tries:99},new Error('offline'),1000).next_sync_at,121000)});
test('already created sale is never reverted by failure',()=>{const r=fail({...sale,stage:'backend_done',backend_result:{moysklad:{id:'external'}}},new Error('offline'),1000);assert.equal(r.stage,'backend_done');assert.equal(r.backend_result.moysklad.id,'external')});
