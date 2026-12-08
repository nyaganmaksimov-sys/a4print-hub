import test from 'node:test';
import assert from 'node:assert/strict';
import {compareDocument,inspectDocument,reconciliationFilter,summarizeReconciliation} from '../src/pos-external-reconciliation.js';
test('cash sale matches in minor units',()=>assert.equal(compareDocument({total:12.34,payment_method:'Наличные'},{sum:1234,cashSum:1234,noCashSum:0,qrSum:0},'sale').status,'MATCH'));
test('payment mismatch is not a match',()=>assert.equal(compareDocument({total:100,payment_method:'СБП'},{sum:10000,cashSum:10000,noCashSum:0,qrSum:0},'sale').status,'MISMATCH'));
test('cash amount mismatch',()=>assert.equal(compareDocument({amount:200},{sum:10000},'cash').status,'MISMATCH'));
test('missing amount is unverified',()=>assert.equal(compareDocument({amount:0},{sum:null},'cash').status,'UNVERIFIED'));
test('unknown payment not assumed correct',()=>assert.equal(compareDocument({total:100,payment_method:'unknown'},{sum:10000},'sale').status,'UNVERIFIED'));
test('external inspection only reads and preserves unavailable status',async()=>{const result=await inspectDocument({token:'mock',local:{amount:100},kind:'cash',id:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',entity:'retaildrawercashin',fetcher:async(url,options)=>{assert.equal(options.method,'GET');return {status:429,ok:false}}});assert.equal(result.status,'UNAVAILABLE')});

test('inclusive Moscow day becomes half-open UTC range',()=>assert.deepEqual(reconciliationFilter({kind:'sale',from:'2026-12-08',to:'2026-12-08'}),{kind:'sale',from:'2026-12-07T21:00:00.000Z',to:'2026-12-08T21:00:00.000Z'}));
test('reject invalid filters',()=>{for(const q of [{kind:'other'},{from:'2026-02-30',to:'2026-03-01'},{from:'2026-12-08'},{from:'2026-12-08',to:'2026-12-07'}])assert.equal(reconciliationFilter(q),null)});
test('absolute discrepancy cannot cancel opposite signs',()=>{const x=summarizeReconciliation([{status:'MISMATCH',local_amount:120,external_amount:100},{status:'MISMATCH',local_amount:80,external_amount:100},{status:'UNAVAILABLE'}]);assert.equal(x.absolute_amount_difference,40);assert.equal(x.amount_compared,2);assert.equal(x.status_counts.UNAVAILABLE,1)});
